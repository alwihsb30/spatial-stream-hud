"""Viewport-agnostic aegis-spatial-bus/v1 WebSocket message contract."""

from __future__ import annotations

import json
import math
from typing import Any
from urllib.parse import urlparse

from . import DAEMON_NAME, PROTOCOL_VERSION

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
STREAM_PATH = "/v1/stream"
HEALTH_PATH = "/healthz"
COORD_SPACE = "rh-norm-yup"
MAX_CLIENT_MESSAGE_CHARS = 4096

_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
_ALLOWED_ORIGIN_SCHEMES = frozenset({"http", "https"})
_VALID_HAND_IDS = frozenset({"L", "R"})
_VALID_POSES = frozenset({"OPEN", "PINCH", "FIST", "POINT"})


def is_loopback_host(host: str) -> bool:
    """Return True strictly for loopback bind addresses."""
    if not isinstance(host, str):
        return False
    return host.strip().lower().strip("[]") in _LOOPBACK_HOSTS


def is_allowed_origin(origin: str | None) -> bool:
    """Allow native clients (no Origin header) and loopback HTTP(S) origins only."""
    if origin is None or origin.strip() == "":
        return True
    trimmed = origin.strip()
    if trimmed.lower() == "null":
        return False
    try:
        parsed = urlparse(trimmed)
    except ValueError:
        return False
    if parsed.scheme.lower() not in _ALLOWED_ORIGIN_SCHEMES:
        return False
    hostname = parsed.hostname
    if not hostname:
        return False
    return hostname.lower() in _LOOPBACK_HOSTS


def _round4(value: float) -> float:
    return round(float(value), 4) if math.isfinite(value) else 0.0


def sanitize_hand_payload(hand: dict[str, Any]) -> dict[str, Any]:
    """Strip any non-canonical fields (such as raw 21-point skeletons) from wire output."""
    hand_id = hand.get("id", "R")
    if hand_id not in _VALID_HAND_IDS:
        hand_id = "R"
    pose = hand.get("pose", "OPEN")
    if pose not in _VALID_POSES:
        pose = "OPEN"

    raw_palm = hand.get("palm", (0.0, 0.0, 0.0))
    raw_quat = hand.get("quat", (0.0, 0.0, 0.0, 1.0))

    return {
        "id": hand_id,
        "conf": _round4(float(hand.get("conf", 0.0))),
        "palm": [_round4(raw_palm[0]), _round4(raw_palm[1]), _round4(raw_palm[2])],
        "quat": [
            _round4(raw_quat[0]),
            _round4(raw_quat[1]),
            _round4(raw_quat[2]),
            _round4(raw_quat[3]),
        ],
        "scale": _round4(float(hand.get("scale", 0.0))),
        "pinch": _round4(float(hand.get("pinch", 0.0))),
        "grab": _round4(float(hand.get("grab", 0.0))),
        "pose": pose,
    }


def build_hello_message(target_hz: int) -> dict[str, Any]:
    return {
        "v": PROTOCOL_VERSION,
        "ch": "sys",
        "type": "hello",
        "daemon": DAEMON_NAME,
        "capabilities": ["hands.2h"],
        "targetHz": int(target_hz),
        "coordSpace": COORD_SPACE,
    }


def build_hand_frame_message(
    seq: int,
    ts_ms: int,
    inf_ms: float,
    hands: list[dict[str, Any]],
) -> dict[str, Any]:
    safe_inf = round(float(inf_ms), 2) if math.isfinite(inf_ms) and inf_ms >= 0 else 0.0
    return {
        "v": PROTOCOL_VERSION,
        "ch": "hands",
        "type": "frame",
        "seq": int(seq),
        "ts": int(ts_ms),
        "infMs": safe_inf,
        "hands": [sanitize_hand_payload(h) for h in hands],
    }


def build_status_message(
    state: str,
    fps: float,
    inf_p50_ms: float,
    camera_state: str,
) -> dict[str, Any]:
    safe_fps = round(float(fps), 1) if math.isfinite(fps) and fps >= 0 else 0.0
    safe_p50 = round(float(inf_p50_ms), 1) if math.isfinite(inf_p50_ms) and inf_p50_ms >= 0 else 0.0
    return {
        "v": PROTOCOL_VERSION,
        "ch": "hands",
        "type": "status",
        "state": str(state),
        "fps": safe_fps,
        "infP50Ms": safe_p50,
        "cameraState": str(camera_state),
    }


def build_pong_message(client_t: float | int) -> dict[str, Any]:
    safe_t: float | int = 0
    if isinstance(client_t, (int, float)) and not isinstance(client_t, bool) and math.isfinite(client_t):
        safe_t = client_t
    return {
        "v": PROTOCOL_VERSION,
        "ch": "sys",
        "type": "pong",
        "t": safe_t,
    }


def parse_client_message(raw: str) -> dict[str, Any] | None:
    """Safely parse and validate inbound client control messages."""
    if not isinstance(raw, str) or len(raw) == 0 or len(raw) > MAX_CLIENT_MESSAGE_CHARS:
        return None
    try:
        payload = json.loads(raw)
    except (ValueError, TypeError):
        return None
    if not isinstance(payload, dict):
        return None

    msg_type = payload.get("type")
    if msg_type == "ping":
        raw_t = payload.get("t", 0)
        if isinstance(raw_t, (int, float)) and not isinstance(raw_t, bool) and math.isfinite(raw_t):
            return {"type": "ping", "t": raw_t}
        return {"type": "ping", "t": 0}

    if msg_type == "config":
        result: dict[str, Any] = {"type": "config"}
        if "paused" in payload:
            if not isinstance(payload["paused"], bool):
                return None
            result["paused"] = payload["paused"]
        if "maxHands" in payload:
            mh = payload["maxHands"]
            if mh in (1, 2) and not isinstance(mh, bool):
                result["maxHands"] = int(mh)
            else:
                return None
        return result

    return None
