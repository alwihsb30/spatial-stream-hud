"""Local download and cache management for the MediaPipe HandLandmarker task model."""

from __future__ import annotations

from pathlib import Path
from urllib.request import urlopen

DEFAULT_MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
    "hand_landmarker/float16/1/hand_landmarker.task"
)
MIN_MODEL_BYTES = 1_000_000


def get_default_model_path() -> Path:
    """Return daemon/models/hand_landmarker.task relative to the daemon package root."""
    return Path(__file__).resolve().parent.parent / "models" / "hand_landmarker.task"


def ensure_hand_model(
    model_path: Path | None = None,
    url: str = DEFAULT_MODEL_URL,
) -> Path:
    """Ensure the MediaPipe float16 hand_landmarker.task model exists locally."""
    target = Path(model_path) if model_path is not None else get_default_model_path()
    if target.is_file() and target.stat().st_size > MIN_MODEL_BYTES:
        return target

    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_suffix(target.suffix + ".tmp")

    print(f"[AEGIS DAEMON] Downloading hand_landmarker.task -> {target}")
    try:
        with urlopen(url, timeout=60) as resp, tmp_path.open("wb") as fh:
            while True:
                chunk = resp.read(1024 * 256)
                if not chunk:
                    break
                fh.write(chunk)
        size = tmp_path.stat().st_size
        if size <= MIN_MODEL_BYTES:
            raise RuntimeError(f"Downloaded model too small ({size} bytes): {url}")
        tmp_path.replace(target)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise

    print(f"[AEGIS DAEMON] Model ready ({target.stat().st_size // 1024} KB)")
    return target
