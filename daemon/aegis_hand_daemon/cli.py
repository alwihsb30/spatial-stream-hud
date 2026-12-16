"""CLI entrypoint for the AEGIS native 2-hand spatial WebSocket daemon."""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

from .model_manager import ensure_hand_model
from .protocol import DEFAULT_HOST, DEFAULT_PORT, HEALTH_PATH, STREAM_PATH, is_loopback_host
from .server import SpatialDaemonServer
from .vision import VisionConfig, VisionDependencyError, VisionPipeline, load_vision_dependencies


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="aegis-hand-daemon",
        description="Local 2-hand MediaPipe spatial tracking daemon (aegis-spatial-bus/v1)",
    )
    parser.add_argument("--host", default=DEFAULT_HOST, help="Loopback bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="WebSocket port (default: 8765)")
    parser.add_argument("--camera", type=int, default=0, help="OpenCV camera index (default: 0)")
    parser.add_argument("--width", type=int, default=640, help="Capture width (default: 640)")
    parser.add_argument("--height", type=int, default=480, help="Capture height (default: 480)")
    parser.add_argument("--fps", type=int, default=30, help="Target capture FPS (default: 30)")
    parser.add_argument(
        "--always-on",
        action="store_true",
        help="Keep webcam hot even when no WebSocket client is connected",
    )
    parser.add_argument(
        "--setup-only",
        action="store_true",
        help="Download/verify hand_landmarker.task model cache and exit",
    )
    parser.add_argument(
        "--print-frames",
        action="store_true",
        help="Print compact live spatial telemetry (~5 Hz) to stdout",
    )
    parser.add_argument(
        "--model-path",
        type=Path,
        default=None,
        help="Optional override path for hand_landmarker.task",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.setup_only:
        path = ensure_hand_model(args.model_path)
        print(f"[AEGIS DAEMON] Setup complete: {path}")
        return 0

    if not is_loopback_host(args.host):
        print(f"[AEGIS DAEMON] ERROR: --host must be a loopback address, got {args.host!r}", file=sys.stderr)
        return 2

    try:
        load_vision_dependencies()
    except VisionDependencyError as exc:
        print(f"[AEGIS DAEMON] ERROR: {exc}", file=sys.stderr)
        return 1

    vision_cfg = VisionConfig(
        camera_index=args.camera,
        width=args.width,
        height=args.height,
        fps=args.fps,
        num_hands=2,
        always_on=bool(args.always_on),
        model_path=args.model_path,
        print_frames=bool(args.print_frames),
    )

    server_holder: list[SpatialDaemonServer] = []

    def _on_frame(frame_msg: dict) -> None:
        if server_holder:
            server_holder[0].publish_frame(frame_msg)

    def _on_status(state: str, fps: float, inf_p50_ms: float, camera_state: str) -> None:
        if server_holder:
            server_holder[0].publish_status(state, fps, inf_p50_ms, camera_state)

    vision = VisionPipeline(vision_cfg, on_frame=_on_frame, on_status=_on_status)
    server = SpatialDaemonServer(vision=vision, host=args.host, port=args.port, target_hz=args.fps)
    server_holder.append(server)

    mode_label = "always-on" if args.always_on else "on-demand"
    print(f"[AEGIS DAEMON] ws://{args.host}:{args.port}{STREAM_PATH}")
    print(f"[AEGIS DAEMON] http://{args.host}:{args.port}{HEALTH_PATH}")
    print(
        f"[AEGIS DAEMON] camera={args.camera} {args.width}x{args.height}@{args.fps}fps ({mode_label}) | Ctrl+C to stop",
        flush=True,
    )

    try:
        asyncio.run(server.serve_forever())
    except KeyboardInterrupt:
        print("\n[AEGIS DAEMON] Shutdown complete.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
