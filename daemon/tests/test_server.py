"""Integration tests for SpatialDaemonServer loopback WS/HTTP endpoints with a fake vision source."""

from __future__ import annotations

import asyncio
import json
import urllib.error
import urllib.request
from typing import Any

import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus

from aegis_hand_daemon.protocol import build_hand_frame_message
from aegis_hand_daemon.server import SpatialDaemonServer


class _FakeVision:
    def __init__(self) -> None:
        self.started = False
        self.stopped = False
        self.consumer_counts: list[int] = []
        self.max_hands_history: list[int] = []

    def start(self) -> None:
        self.started = True

    def stop(self) -> None:
        self.stopped = True

    def set_consumer_count(self, count: int) -> None:
        self.consumer_counts.append(count)

    def set_max_hands(self, max_hands: int) -> None:
        self.max_hands_history.append(max_hands)

    def get_status(self) -> dict[str, Any]:
        return {"state": "IDLE", "fps": 0.0, "infP50Ms": 0.0, "cameraState": "CLOSED", "seq": 0}


def test_server_refuses_non_loopback_host() -> None:
    with pytest.raises(ValueError):
        SpatialDaemonServer(vision=_FakeVision(), host="0.0.0.0", port=0)


def test_server_health_origin_guard_stream_ping_and_config() -> None:
    async def _run() -> None:
        vision = _FakeVision()
        server = SpatialDaemonServer(vision=vision, host="127.0.0.1", port=0, target_hz=30)
        await server.start()
        port = server.bound_port

        try:
            assert vision.started is True

            # 1. GET /healthz returns 200 OK JSON
            health_url = f"http://127.0.0.1:{port}/healthz"
            health_resp = await asyncio.to_thread(lambda: urllib.request.urlopen(health_url, timeout=5).read())
            health = json.loads(health_resp.decode("utf-8"))
            assert health["ok"] is True
            assert health["clients"] == 0

            # 2. Unknown path returns 404
            def _fetch_404() -> int:
                try:
                    urllib.request.urlopen(f"http://127.0.0.1:{port}/wrong", timeout=5)
                    return 200
                except urllib.error.HTTPError as exc:
                    return exc.code

            assert await asyncio.to_thread(_fetch_404) == 404

            # 3. Disallowed Origin is rejected with 403 Forbidden
            with pytest.raises(InvalidStatus) as exc_info:
                async with connect(
                    f"ws://127.0.0.1:{port}/v1/stream",
                    origin="https://evil.com",
                ):
                    pass
            assert exc_info.value.response.status_code == 403

            # 4. Allowed loopback origin connects, receives hello + status + frame, answers ping, honors config
            async with connect(
                f"ws://127.0.0.1:{port}/v1/stream",
                origin="http://127.0.0.1:5173",
            ) as ws:
                hello = json.loads(await asyncio.wait_for(ws.recv(), timeout=2))
                status = json.loads(await asyncio.wait_for(ws.recv(), timeout=2))
                assert hello["type"] == "hello"
                assert hello["coordSpace"] == "rh-norm-yup"
                assert status["type"] == "status"
                assert server.get_active_consumer_count() == 1

                # Push a frame from fake vision side
                sample_frame = build_hand_frame_message(
                    seq=1,
                    ts_ms=1000,
                    inf_ms=6.5,
                    hands=[
                        {
                            "id": "R",
                            "conf": 0.98,
                            "palm": [0.1, 0.2, 0.0],
                            "quat": [0.0, 0.0, 0.0, 1.0],
                            "scale": 0.2,
                            "pinch": 0.9,
                            "grab": 0.2,
                            "pose": "PINCH",
                        }
                    ],
                )
                server.publish_frame(sample_frame)
                received_frame = json.loads(await asyncio.wait_for(ws.recv(), timeout=2))
                assert received_frame["type"] == "frame"
                assert received_frame["seq"] == 1
                assert received_frame["hands"][0]["pose"] == "PINCH"

                # Ping -> Pong
                await ws.send(json.dumps({"type": "ping", "t": 99.5}))
                pong = json.loads(await asyncio.wait_for(ws.recv(), timeout=2))
                assert pong == {"v": 1, "ch": "sys", "type": "pong", "t": 99.5}

                # Update maxHands while active, then pause to verify demand drops to 0
                await ws.send(json.dumps({"type": "config", "maxHands": 1}))
                await asyncio.sleep(0.05)
                assert server.get_active_consumer_count() == 1
                assert vision.max_hands_history[-1] == 1

                await ws.send(json.dumps({"type": "config", "paused": True}))
                await asyncio.sleep(0.05)
                assert server.get_active_consumer_count() == 0
                assert vision.consumer_counts[-1] == 0

            # 5. Native client without Origin header connects cleanly
            async with connect(f"ws://127.0.0.1:{port}/v1/stream", origin=None) as ws_native:
                hello_native = json.loads(await asyncio.wait_for(ws_native.recv(), timeout=2))
                assert hello_native["type"] == "hello"
        finally:
            await server.stop()
            assert vision.stopped is True

    asyncio.run(_run())
