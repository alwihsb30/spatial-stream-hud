"""Background capture + MediaPipe HandLandmarker VIDEO pipeline with on-demand webcam lifecycle."""

from __future__ import annotations

import collections
import importlib
import statistics
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from .model_manager import ensure_hand_model
from .protocol import build_hand_frame_message
from .spatial_math import SpatialHandProcessor

FrameCallback = Callable[[dict], None]
StatusCallback = Callable[[str, float, float, str], None]

_SHARED_LIB_ERROR_MARKERS = (
    "cannot open shared object file",
    "libstdc++.so",
    "libz.so",
    "libglib-",
    "libgl.so",
    "libgcc_s.so",
)


class VisionDependencyError(RuntimeError):
    """Raised when native vision dependencies (cv2 / mediapipe / numpy) fail to load."""


def _is_shared_library_load_error(exc: BaseException) -> bool:
    parts: list[str] = []
    cur: BaseException | None = exc
    seen: set[int] = set()
    while cur is not None and id(cur) not in seen:
        seen.add(id(cur))
        parts.append(str(cur).lower())
        cur = cur.__cause__ or cur.__context__
    combined = " ".join(parts)
    return any(marker in combined for marker in _SHARED_LIB_ERROR_MARKERS)


def load_vision_dependencies() -> tuple[Any, Any, Any, Any]:
    """Import and return (cv2, mediapipe, mp.tasks.python, mp.tasks.python.vision) or raise VisionDependencyError."""
    modules: list[Any] = []
    for mod_name in (
        "cv2",
        "mediapipe",
        "mediapipe.tasks.python",
        "mediapipe.tasks.python.vision",
    ):
        try:
            modules.append(importlib.import_module(mod_name))
        except (ImportError, OSError) as exc:
            if _is_shared_library_load_error(exc):
                hint = (
                    "Missing native shared library (common on NixOS with PyPI manylinux wheels).\n"
                    "  - Run inside the repository dev shell: `nix develop` then `npm run daemon`\n"
                    "  - Or enable `programs.nix-ld` with `stdenv.cc.cc.lib`, `zlib`, `glib`, `libglvnd`, "
                    "`libxcb`, `libx11`, `libxext`, `libsm`, and `libice`."
                )
            else:
                hint = (
                    "Ensure daemon dependencies are installed with `npm run daemon:setup` "
                    "(or `uv sync --directory daemon`)."
                )
            raise VisionDependencyError(
                f"Failed to import vision dependency '{mod_name}': {exc}\n{hint}"
            ) from exc

    return (modules[0], modules[1], modules[2], modules[3])


@dataclass
class VisionConfig:
    camera_index: int = 0
    width: int = 640
    height: int = 480
    fps: int = 30
    num_hands: int = 2
    always_on: bool = False
    idle_release_sec: float = 2.0
    model_path: Path | None = None
    print_frames: bool = False


class VisionPipeline:
    """Single-thread capture + inference loop publishing latest canonical spatial frames."""

    def __init__(
        self,
        config: VisionConfig,
        on_frame: FrameCallback,
        on_status: StatusCallback | None = None,
    ) -> None:
        self.config = config
        self._on_frame = on_frame
        self._on_status = on_status
        self._processor = SpatialHandProcessor(max_hands=config.num_hands)

        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._wake_event = threading.Event()
        self._thread: threading.Thread | None = None

        self._active_consumers = 0
        self._desired_max_hands = 2 if config.num_hands == 2 else 1
        self._last_demand_monotonic = time.monotonic()

        self._seq = 0
        self._last_ts_ms = -1
        self._state = "IDLE"
        self._camera_state = "CLOSED"
        self._fps = 0.0
        self._inf_p50_ms = 0.0
        self._inf_samples: collections.deque[float] = collections.deque(maxlen=45)
        self._frame_times: collections.deque[float] = collections.deque(maxlen=45)
        self._last_status_emit = 0.0

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(
            target=self._run_loop,
            name="aegis-vision-loop",
            daemon=True,
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        self._wake_event.set()
        if self._thread is not None:
            self._thread.join(timeout=5.0)
            self._thread = None
        self._set_status("STOPPED", "CLOSED", force=True)

    def set_consumer_count(self, count: int) -> None:
        safe = max(0, int(count))
        with self._lock:
            self._active_consumers = safe
            if safe > 0:
                self._last_demand_monotonic = time.monotonic()
        self._wake_event.set()

    def set_max_hands(self, max_hands: int) -> None:
        clamped = 1 if max_hands == 1 else 2
        with self._lock:
            self._desired_max_hands = clamped
            self._processor.set_max_hands(clamped)

    def get_status(self) -> dict[str, object]:
        with self._lock:
            return {
                "state": self._state,
                "fps": round(self._fps, 1),
                "infP50Ms": round(self._inf_p50_ms, 1),
                "cameraState": self._camera_state,
                "seq": self._seq,
            }

    def _should_keep_camera_open(self) -> bool:
        if self.config.always_on:
            return True
        with self._lock:
            if self._active_consumers > 0:
                return True
            idle_sec = time.monotonic() - self._last_demand_monotonic
            return idle_sec < self.config.idle_release_sec

    def _set_status(self, state: str, camera_state: str, force: bool = False) -> None:
        now = time.monotonic()
        with self._lock:
            changed = state != self._state or camera_state != self._camera_state
            self._state = state
            self._camera_state = camera_state
            fps = self._fps
            p50 = self._inf_p50_ms
            if not force and not changed and (now - self._last_status_emit) < 1.0:
                return
            self._last_status_emit = now
        if self._on_status is not None:
            self._on_status(state, fps, p50, camera_state)

    def _open_camera(self, cv2_mod: object):
        index = self.config.camera_index
        backends: list[int] = []
        if sys.platform == "win32":
            backends.extend([cv2_mod.CAP_DSHOW, cv2_mod.CAP_MSMF])
        backends.append(cv2_mod.CAP_ANY)

        for backend in backends:
            cap = cv2_mod.VideoCapture(index, backend)
            if cap is not None and cap.isOpened():
                cap.set(cv2_mod.CAP_PROP_BUFFERSIZE, 1)
                cap.set(cv2_mod.CAP_PROP_FRAME_WIDTH, self.config.width)
                cap.set(cv2_mod.CAP_PROP_FRAME_HEIGHT, self.config.height)
                cap.set(cv2_mod.CAP_PROP_FPS, self.config.fps)
                return cap
            if cap is not None:
                cap.release()
        return None

    def _build_landmarker(self, mp_python: object, mp_vision: object, model_path: Path, num_hands: int):
        base_options = mp_python.BaseOptions(model_asset_path=str(model_path))
        options = mp_vision.HandLandmarkerOptions(
            base_options=base_options,
            running_mode=mp_vision.RunningMode.VIDEO,
            num_hands=num_hands,
            min_hand_detection_confidence=0.60,
            min_hand_presence_confidence=0.55,
            min_tracking_confidence=0.55,
        )
        return mp_vision.HandLandmarker.create_from_options(options)

    def _run_loop(self) -> None:
        try:
            cv2, mp, mp_python, mp_vision = load_vision_dependencies()
        except VisionDependencyError as exc:
            print(f"[AEGIS DAEMON] ERROR: {exc}", file=sys.stderr, flush=True)
            self._set_status("DEPENDENCY_ERROR", "ERROR", force=True)
            return

        model_path = ensure_hand_model(self.config.model_path)
        cap = None
        landmarker = None
        active_num_hands = self._desired_max_hands
        target_interval_sec = 1.0 / max(1, self.config.fps)
        last_print_time = 0.0

        try:
            while not self._stop_event.is_set():
                want_open = self._should_keep_camera_open()

                if not want_open:
                    if cap is not None:
                        cap.release()
                        cap = None
                    if landmarker is not None:
                        landmarker.close()
                        landmarker = None
                    self._processor.reset()
                    self._inf_samples.clear()
                    self._frame_times.clear()
                    with self._lock:
                        self._fps = 0.0
                        self._inf_p50_ms = 0.0
                    self._set_status("IDLE", "CLOSED")
                    self._wake_event.wait(timeout=0.25)
                    self._wake_event.clear()
                    continue

                if cap is None:
                    self._set_status("OPENING", "OPENING", force=True)
                    cap = self._open_camera(cv2)
                    if cap is None:
                        self._set_status("CAMERA_ERROR", "ERROR", force=True)
                        self._wake_event.wait(timeout=1.5)
                        self._wake_event.clear()
                        continue

                with self._lock:
                    desired_hands = self._desired_max_hands

                if landmarker is None or desired_hands != active_num_hands:
                    if landmarker is not None:
                        landmarker.close()
                    landmarker = self._build_landmarker(
                        mp_python,
                        mp_vision,
                        model_path,
                        desired_hands,
                    )
                    active_num_hands = desired_hands
                    self._last_ts_ms = -1
                    self._processor.reset()

                loop_start = time.monotonic()
                ok, frame_bgr = cap.read()
                if not ok or frame_bgr is None:
                    self._set_status("CAMERA_READ_RETRY", "OPEN")
                    self._stop_event.wait(timeout=0.05)
                    continue

                # Selfie-mirror frame prior to MediaPipe so "Left"/"Right" match user hands naturally.
                rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
                rgb_mirrored = cv2.flip(rgb, 1)
                mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb_mirrored)

                raw_ts_ms = int(time.monotonic() * 1000.0)
                ts_ms = max(self._last_ts_ms + 1, raw_ts_ms)
                self._last_ts_ms = ts_ms

                t0 = time.perf_counter()
                result = landmarker.detect_for_video(mp_image, ts_ms)
                inf_ms = (time.perf_counter() - t0) * 1000.0

                handedness_pairs: list[tuple[str, float] | None] = []
                raw_handedness = getattr(result, "handedness", None) or []
                for entry in raw_handedness:
                    if entry and len(entry) > 0:
                        cat = entry[0]
                        label = getattr(cat, "category_name", "") or getattr(cat, "display_name", "")
                        score = float(getattr(cat, "score", 0.0))
                        handedness_pairs.append((label, score))
                    else:
                        handedness_pairs.append(None)

                hand_landmarks = getattr(result, "hand_landmarks", None) or []
                hand_world_landmarks = getattr(result, "hand_world_landmarks", None) or None
                hands = self._processor.process_frame(
                    hand_landmarks,
                    handedness_pairs,
                    now_ms=float(ts_ms),
                    mirror_x=False,
                    world_landmarks_list=hand_world_landmarks,
                )

                now_mono = time.monotonic()
                self._inf_samples.append(inf_ms)
                self._frame_times.append(now_mono)
                fps_now = 0.0
                if len(self._frame_times) >= 2:
                    span = self._frame_times[-1] - self._frame_times[0]
                    if span > 0.02:
                        fps_now = (len(self._frame_times) - 1) / span
                p50_now = statistics.median(self._inf_samples) if self._inf_samples else 0.0

                with self._lock:
                    self._seq += 1
                    seq = self._seq
                    self._fps = fps_now
                    self._inf_p50_ms = p50_now

                wall_ts_ms = int(time.time() * 1000.0)
                frame_msg = build_hand_frame_message(seq=seq, ts_ms=wall_ts_ms, inf_ms=inf_ms, hands=hands)
                self._on_frame(frame_msg)
                self._set_status("TRACKING" if hands else "NO_HAND", "OPEN")

                if self.config.print_frames and (now_mono - last_print_time) >= 0.2:
                    last_print_time = now_mono
                    summary = ", ".join(
                        f"{h['id']}:{h['pose']} p={h['pinch']:.2f} xyz={h['palm']}"
                        for h in hands
                    ) or "none"
                    print(
                        f"[AEGIS DAEMON] seq={seq} fps={fps_now:.1f} inf={inf_ms:.1f}ms hands=[{summary}]",
                        flush=True,
                    )

                elapsed = time.monotonic() - loop_start
                sleep_sec = target_interval_sec - elapsed
                if sleep_sec > 0.001:
                    self._stop_event.wait(timeout=sleep_sec)
        finally:
            if cap is not None:
                cap.release()
            if landmarker is not None:
                landmarker.close()
