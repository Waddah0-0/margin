"""Unit tests for desktop launcher helpers (window state and native bridge)."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

from margin_api.files import FileStore


def _load_launcher() -> Any:
    path = Path(__file__).resolve().parent.parent / "desktop" / "launcher.py"
    spec = importlib.util.spec_from_file_location("margin_desktop_launcher", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_window_state_roundtrip_and_clamping(tmp_path: Path) -> None:
    launcher = _load_launcher()
    state_file = tmp_path / "window.json"

    default = launcher.load_window_state(state_file)
    assert default["width"] == launcher.DEFAULT_WIDTH
    assert default["height"] == launcher.DEFAULT_HEIGHT
    assert default["maximized"] is False

    launcher.save_window_state(
        state_file,
        {"width": 1440, "height": 900, "x": 100, "y": 80, "maximized": True},
    )
    loaded = launcher.load_window_state(state_file)
    assert loaded["width"] == 1440
    assert loaded["height"] == 900
    assert loaded["maximized"] is True

    # Too-small dimensions are clamped up to minimum window size
    launcher.save_window_state(
        state_file,
        {"width": 200, "height": 100, "x": -99999, "y": -99999, "maximized": False},
    )
    clamped = launcher.load_window_state(state_file)
    assert clamped["width"] == launcher.MIN_WIDTH
    assert clamped["height"] == launcher.MIN_HEIGHT


def test_desktop_bridge_validation_and_file_filters(tmp_path: Path) -> None:
    launcher = _load_launcher()
    store = FileStore(str(tmp_path))
    bridge = launcher.DesktopBridge(store)

    # Rejects non-http(s) URLs
    assert bridge.open_external("file:///C:/Windows/win.ini") is False
    assert bridge.open_external("javascript:alert(1)") is False

    # Missing run folder returns False cleanly
    assert bridge.open_run_folder("no-such-run") is False

    # File filter helper formats Windows dialog patterns
    assert launcher._file_type_filters([".csv", "xlsx"]) == (
        "Supported files (*.csv;*.xlsx)",
        "All files (*.*)",
    )
    assert launcher._file_type_filters(None) == ("All files (*.*)",)
