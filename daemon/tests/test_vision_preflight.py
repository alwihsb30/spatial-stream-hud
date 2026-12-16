"""Unit tests for fail-fast native vision dependency loading and CLI preflight."""

from __future__ import annotations

import types

import pytest

from aegis_hand_daemon import cli, vision


def test_load_vision_dependencies_success(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_modules = {
        "cv2": types.SimpleNamespace(name="cv2"),
        "mediapipe": types.SimpleNamespace(name="mediapipe"),
        "mediapipe.tasks.python": types.SimpleNamespace(name="mp_python"),
        "mediapipe.tasks.python.vision": types.SimpleNamespace(name="mp_vision"),
    }

    monkeypatch.setattr(vision.importlib, "import_module", lambda name: fake_modules[name])
    cv2_mod, mp_mod, mp_python, mp_vision = vision.load_vision_dependencies()

    assert cv2_mod is fake_modules["cv2"]
    assert mp_mod is fake_modules["mediapipe"]
    assert mp_python is fake_modules["mediapipe.tasks.python"]
    assert mp_vision is fake_modules["mediapipe.tasks.python.vision"]


def test_load_vision_dependencies_shared_lib_hint(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fail_libstdcxx(name: str) -> object:
        if name == "cv2":
            raise ImportError("libstdc++.so.6: cannot open shared object file: No such file or directory")
        raise AssertionError(f"Unexpected import after cv2 failure: {name}")

    monkeypatch.setattr(vision.importlib, "import_module", _fail_libstdcxx)

    with pytest.raises(vision.VisionDependencyError) as exc_info:
        vision.load_vision_dependencies()

    msg = str(exc_info.value)
    assert "cv2" in msg
    assert "libstdc++.so.6" in msg
    assert "nix develop" in msg
    assert "programs.nix-ld" in msg


def test_load_vision_dependencies_missing_module_hint(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fail_mediapipe(name: str) -> object:
        if name == "cv2":
            return types.SimpleNamespace()
        raise ModuleNotFoundError(f"No module named '{name}'")

    monkeypatch.setattr(vision.importlib, "import_module", _fail_mediapipe)

    with pytest.raises(vision.VisionDependencyError) as exc_info:
        vision.load_vision_dependencies()

    msg = str(exc_info.value)
    assert "mediapipe" in msg
    assert "daemon:setup" in msg


def test_cli_fails_fast_before_starting_server(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    def _raise_dep_error() -> tuple[object, object, object, object]:
        raise vision.VisionDependencyError("Failed to import vision dependency 'cv2': libstdc++.so.6 missing")

    def _forbid_server_init(*_args: object, **_kwargs: object) -> object:
        raise AssertionError("SpatialDaemonServer should not be constructed when vision deps fail")

    monkeypatch.setattr(cli, "load_vision_dependencies", _raise_dep_error)
    monkeypatch.setattr(cli, "SpatialDaemonServer", _forbid_server_init)

    code = cli.main([])
    captured = capsys.readouterr()

    assert code == 1
    assert "libstdc++.so.6 missing" in captured.err
    assert captured.out == ""


def test_vision_pipeline_reports_dependency_error_status(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    statuses: list[tuple[str, float, float, str]] = []

    def _raise_dep_error() -> tuple[object, object, object, object]:
        raise vision.VisionDependencyError("Failed to import vision dependency 'cv2': libstdc++.so.6 missing")

    monkeypatch.setattr(vision, "load_vision_dependencies", _raise_dep_error)

    pipeline = vision.VisionPipeline(
        vision.VisionConfig(),
        on_frame=lambda _frame: None,
        on_status=lambda state, fps, p50, cam: statuses.append((state, fps, p50, cam)),
    )
    pipeline._run_loop()

    captured = capsys.readouterr()
    assert "DEPENDENCY_ERROR" == pipeline.get_status()["state"]
    assert "ERROR" == pipeline.get_status()["cameraState"]
    assert statuses == [("DEPENDENCY_ERROR", 0.0, 0.0, "ERROR")]
    assert "libstdc++.so.6 missing" in captured.err
