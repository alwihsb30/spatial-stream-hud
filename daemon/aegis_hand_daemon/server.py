"""Loopback-only asyncio WebSocket server for the aegis-spatial-bus/v1 protocol."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Protocol
from urllib.parse import urlparse

from websockets.asyncio.server import Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from .protocol import (
    DEFAULT_HOST,
    DEFAULT_PORT,
    HEALTH_PATH,
    STREAM_PATH,
    build_hello_message,
    build_pong_message,
    build_status_message,
    is_allowed_origin,
    is_loopback_host,
    parse_client_message,
)


class VisionController(Protocol):
    def start(self) -> None: ...
    def stop(self) -> None: ...
    def set_consumer_count(self, count: int) -> None: ...
    def set_max_hands(self, max_hands: int) -> None: ...
    def get_status(self) -> dict[str, Any]: ...


@dataclass
class _ClientSession:
    ws: ServerConnection
    paused: bool = False
    max_hands: int = 2
    sending: bool = False


class SpatialDaemonServer:
    """Serves /v1/stream (WS) and /healthz (HTTP) strictly on loopback addresses."""

    def __init__(
        self,
        vision: VisionController,
        host: str = DEFAULT_HOST,
        port: int = DEFAULT_PORT,
        target_hz: int = 30,
    ) -> None:
        if not is_loopback_host(host):
            raise ValueError(f"Refusing to bind non-loopback host: {host!r}")
        self.host = host
        self.port = int(port)
        self.target_hz = int(target_hz)
        self._vision = vision

        self._loop: asyncio.AbstractEventLoop | None = None
        self._server: Server | None = None
        self._clients: dict[ServerConnection, _ClientSession] = {}
        self._pending_frame_json: str | None = None
        self._frame_event: asyncio.Event | None = None
        self._broadcast_task: asyncio.Task[None] | None = None
        self._bg_tasks: set[asyncio.Task[None]] = set()
        self._bound_port: int = self.port

    def _spawn_send(
        self,
        session: _ClientSession,
        encoded: str,
        drop_if_busy: bool = False,
    ) -> None:
        task = asyncio.create_task(self._send_safe(session, encoded, drop_if_busy=drop_if_busy))
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)

    @property
    def bound_port(self) -> int:
        return self._bound_port

    def get_active_consumer_count(self) -> int:
        return sum(1 for session in self._clients.values() if not session.paused)

    def publish_frame(self, frame_msg: dict[str, Any]) -> None:
        """Thread-safe drop-oldest frame submission from the vision thread."""
        loop = self._loop
        event = self._frame_event
        if loop is None or event is None or loop.is_closed():
            return
        encoded = json.dumps(frame_msg, separators=(",", ":"))

        def _enqueue() -> None:
            self._pending_frame_json = encoded
            event.set()

        try:
            loop.call_soon_threadsafe(_enqueue)
        except RuntimeError:
            pass

    def publish_status(self, state: str, fps: float, inf_p50_ms: float, camera_state: str) -> None:
        """Thread-safe status broadcast to connected clients."""
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        msg = build_status_message(state=state, fps=fps, inf_p50_ms=inf_p50_ms, camera_state=camera_state)
        encoded = json.dumps(msg, separators=(",", ":"))

        def _schedule() -> None:
            for session in list(self._clients.values()):
                self._spawn_send(session, encoded, drop_if_busy=True)

        try:
            loop.call_soon_threadsafe(_schedule)
        except RuntimeError:
            pass

    def _sync_vision_demand(self) -> None:
        active_sessions = [s for s in self._clients.values() if not s.paused]
        self._vision.set_consumer_count(len(active_sessions))
        if active_sessions:
            desired = 2 if any(s.max_hands == 2 for s in active_sessions) else 1
            self._vision.set_max_hands(desired)

    def _process_request(self, connection: ServerConnection, request: Any) -> Any:
        parsed_path = urlparse(str(getattr(request, "path", ""))).path
        if parsed_path == HEALTH_PATH:
            status = self._vision.get_status()
            body = json.dumps(
                {
                    "ok": True,
                    "clients": len(self._clients),
                    "activeConsumers": self.get_active_consumer_count(),
                    "vision": status,
                }
            ) + "\n"
            return connection.respond(HTTPStatus.OK, body)

        if parsed_path != STREAM_PATH:
            return connection.respond(HTTPStatus.NOT_FOUND, "Not Found\n")

        origin = request.headers.get("Origin") if getattr(request, "headers", None) is not None else None
        if not is_allowed_origin(origin):
            return connection.respond(HTTPStatus.FORBIDDEN, "Forbidden origin\n")

        return None

    async def _send_safe(
        self,
        session: _ClientSession,
        encoded: str,
        drop_if_busy: bool = False,
    ) -> None:
        if drop_if_busy and session.sending:
            return
        session.sending = True
        try:
            await session.ws.send(encoded)
        except ConnectionClosed:
            pass
        except Exception:
            pass
        finally:
            session.sending = False

    async def _broadcast_loop(self) -> None:
        assert self._frame_event is not None
        while True:
            await self._frame_event.wait()
            self._frame_event.clear()
            encoded = self._pending_frame_json
            self._pending_frame_json = None
            if not encoded:
                continue
            targets = [s for s in list(self._clients.values()) if not s.paused]
            for session in targets:
                if not session.sending:
                    self._spawn_send(session, encoded, drop_if_busy=True)

    async def _handle_client(self, ws: ServerConnection) -> None:
        session = _ClientSession(ws=ws)
        self._clients[ws] = session
        self._sync_vision_demand()

        try:
            hello_json = json.dumps(build_hello_message(self.target_hz), separators=(",", ":"))
            await ws.send(hello_json)

            vstat = self._vision.get_status()
            status_json = json.dumps(
                build_status_message(
                    state=str(vstat.get("state", "IDLE")),
                    fps=float(vstat.get("fps", 0.0)),
                    inf_p50_ms=float(vstat.get("infP50Ms", 0.0)),
                    camera_state=str(vstat.get("cameraState", "CLOSED")),
                ),
                separators=(",", ":"),
            )
            await ws.send(status_json)

            async for raw in ws:
                if not isinstance(raw, str):
                    continue
                msg = parse_client_message(raw)
                if msg is None:
                    continue
                if msg["type"] == "ping":
                    pong_json = json.dumps(build_pong_message(msg["t"]), separators=(",", ":"))
                    await self._send_safe(session, pong_json, drop_if_busy=False)
                elif msg["type"] == "config":
                    if "paused" in msg:
                        session.paused = bool(msg["paused"])
                    if "maxHands" in msg:
                        session.max_hands = int(msg["maxHands"])
                    self._sync_vision_demand()
        except ConnectionClosed:
            pass
        finally:
            self._clients.pop(ws, None)
            self._sync_vision_demand()

    async def start(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._frame_event = asyncio.Event()
        self._server = await serve(
            self._handle_client,
            self.host,
            self.port,
            process_request=self._process_request,
            origins=None,
            compression=None,
            max_size=65536,
            ping_interval=10,
            ping_timeout=10,
        )
        sockets = self._server.sockets
        if sockets:
            self._bound_port = int(sockets[0].getsockname()[1])
        self._broadcast_task = asyncio.create_task(self._broadcast_loop())
        self._vision.start()

    async def stop(self) -> None:
        self._vision.stop()
        if self._broadcast_task is not None:
            self._broadcast_task.cancel()
            try:
                await self._broadcast_task
            except asyncio.CancelledError:
                pass
            self._broadcast_task = None
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None
        self._clients.clear()
        self._frame_event = None
        self._loop = None

    async def serve_forever(self) -> None:
        await self.start()
        try:
            await asyncio.Future()
        finally:
            await self.stop()
