"""Unit tests for the aegis-spatial-bus/v1 protocol contract and origin validation."""

from __future__ import annotations

import json

from aegis_hand_daemon.protocol import (
    COORD_SPACE,
    MAX_CLIENT_MESSAGE_CHARS,
    PROTOCOL_VERSION,
    build_hand_frame_message,
    build_hello_message,
    build_pong_message,
    build_status_message,
    is_allowed_origin,
    is_loopback_host,
    parse_client_message,
)


def test_hello_status_and_pong_messages() -> None:
    hello = build_hello_message(30)
    assert hello == {
        "v": PROTOCOL_VERSION,
        "ch": "sys",
        "type": "hello",
        "daemon": "aegis-spatial-daemon",
        "capabilities": ["hands.2h"],
        "targetHz": 30,
        "coordSpace": COORD_SPACE,
    }

    status = build_status_message("TRACKING", 29.84, 7.46, "OPEN")
    assert status == {
        "v": 1,
        "ch": "hands",
        "type": "status",
        "state": "TRACKING",
        "fps": 29.8,
        "infP50Ms": 7.5,
        "cameraState": "OPEN",
    }

    pong = build_pong_message(1234.5)
    assert pong == {"v": 1, "ch": "sys", "type": "pong", "t": 1234.5}


def test_frame_message_omits_raw_skeletons_and_rounds_canonical_fields() -> None:
    raw_hand = {
        "id": "L",
        "conf": 0.96123456,
        "palm": [-0.281234, 0.041234, 0.089876],
        "quat": [0.0, 0.0, 0.031234, 0.999512],
        "scale": 0.214567,
        "pinch": 0.923456,
        "grab": 0.141234,
        "pose": "PINCH",
        "landmarks": [{"x": 0.1, "y": 0.2, "z": 0.0}] * 21,
        "skeleton": [[0.1, 0.2]] * 21,
    }
    msg = build_hand_frame_message(seq=1042, ts_ms=1734150000123, inf_ms=7.4321, hands=[raw_hand])
    assert msg["v"] == 1
    assert msg["ch"] == "hands"
    assert msg["type"] == "frame"
    assert msg["seq"] == 1042
    assert msg["ts"] == 1734150000123
    assert msg["infMs"] == 7.43
    assert len(msg["hands"]) == 1

    wire_hand = msg["hands"][0]
    assert set(wire_hand.keys()) == {"id", "conf", "palm", "quat", "scale", "pinch", "grab", "pose"}
    assert wire_hand["id"] == "L"
    assert wire_hand["pose"] == "PINCH"
    assert wire_hand["conf"] == 0.9612
    assert wire_hand["palm"] == [-0.2812, 0.0412, 0.0899]
    assert wire_hand["quat"] == [0.0, 0.0, 0.0312, 0.9995]


def test_loopback_origin_and_host_validation() -> None:
    allowed = [
        None,
        "",
        "   ",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "https://localhost:3000",
        "http://[::1]:5173",
    ]
    for origin in allowed:
        assert is_allowed_origin(origin) is True, f"expected allowed: {origin!r}"

    rejected = [
        "https://evil.com",
        "http://127.0.0.1.evil.com",
        "http://localhost.evil.com",
        "http://evil.com?next=http://127.0.0.1:5173",
        "null",
        "file:///etc/passwd",
        "ws://127.0.0.1:8765",
    ]
    for origin in rejected:
        assert is_allowed_origin(origin) is False, f"expected rejected: {origin!r}"

    assert is_loopback_host("127.0.0.1") is True
    assert is_loopback_host("localhost") is True
    assert is_loopback_host("::1") is True
    assert is_loopback_host("0.0.0.0") is False
    assert is_loopback_host("192.168.1.10") is False


def test_parse_client_message_validation() -> None:
    assert parse_client_message(json.dumps({"type": "ping", "t": 42})) == {"type": "ping", "t": 42}
    assert parse_client_message(json.dumps({"type": "ping", "t": "bad"})) == {"type": "ping", "t": 0}
    assert parse_client_message(json.dumps({"type": "config", "paused": True, "maxHands": 1})) == {
        "type": "config",
        "paused": True,
        "maxHands": 1,
    }
    assert parse_client_message(json.dumps({"type": "config", "paused": "yes"})) is None
    assert parse_client_message(json.dumps({"type": "config", "maxHands": 3})) is None
    assert parse_client_message(json.dumps({"type": "unknown"})) is None
    assert parse_client_message("not-json") is None
    assert parse_client_message("") is None
    assert parse_client_message("x" * (MAX_CLIENT_MESSAGE_CHARS + 1)) is None
