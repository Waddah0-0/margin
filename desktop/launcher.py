"""Desktop entry point for margin on Windows (pywebview + Edge WebView2).

Starts ``margin-api`` on a free local port in a background thread, serves the bundled web UI,
opens a native window with a Python bridge (native folder/file pickers, Save As, Explorer,
window state persistence, dark title bar), and shuts the server down cleanly when closed.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import uvicorn
from margin_api.app import create_app
from margin_api.files import FileStore
from margin_api.settings import ApiSettings

APP_USER_MODEL_ID = "Waddah0-0.Margin.Desktop"
REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WIDTH = 1280
DEFAULT_HEIGHT = 840
MIN_WIDTH = 840
MIN_HEIGHT = 600


def _set_windows_app_id() -> None:
    if sys.platform != "win32":
        return
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_USER_MODEL_ID)
    except Exception:  # noqa: BLE001
        pass


def _show_error(title: str, message: str) -> None:
    if sys.platform == "win32" and getattr(sys, "frozen", False):
        try:
            ctypes.windll.user32.MessageBoxW(0, message, title, 0x10)
            return
        except Exception:  # noqa: BLE001
            pass
    print(f"{title}: {message}", file=sys.stderr)


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _resolve_ui_dir() -> Path:
    explicit = os.environ.get("MARGIN_API_UI_DIR")
    if explicit:
        return Path(explicit)
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        bundled = Path(meipass) / "margin_ui"
        if (bundled / "index.html").is_file():
            return bundled
    dev_dist = REPO_ROOT / "ui" / "dist"
    if (dev_dist / "index.html").is_file():
        return dev_dist
    raise RuntimeError(
        "Built web UI not found. Run `npm run build` in ui/ or use desktop/build_windows.py."
    )


def _desktop_root() -> Path:
    base = os.environ.get("LOCALAPPDATA")
    root = Path(base) / "margin" if base else Path.home() / ".margin"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _desktop_files_dir() -> Path:
    files = _desktop_root() / "files"
    files.mkdir(parents=True, exist_ok=True)
    return files


def _ensure_stdio() -> None:
    """In PyInstaller ``console=False`` builds on Windows, stdout/stderr are None.

    Redirect them to a local log file so logging and uvicorn never fail on ``isatty()``.
    """
    if sys.stdout is not None and sys.stderr is not None:
        return
    log_file = (_desktop_root() / "desktop.log").open("a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = log_file
    if sys.stderr is None:
        sys.stderr = log_file


def _virtual_screen_bounds() -> tuple[int, int, int, int] | None:
    """Return ``(left, top, right, bottom)`` of the Windows virtual desktop, or None."""
    if sys.platform != "win32":
        return None
    try:
        user32 = ctypes.windll.user32
        left = int(user32.GetSystemMetrics(76))  # SM_XVIRTUALSCREEN
        top = int(user32.GetSystemMetrics(77))  # SM_YVIRTUALSCREEN
        width = int(user32.GetSystemMetrics(78))  # SM_CXVIRTUALSCREEN
        height = int(user32.GetSystemMetrics(79))  # SM_CYVIRTUALSCREEN
        if width > 0 and height > 0:
            return (left, top, left + width, top + height)
    except Exception:  # noqa: BLE001
        pass
    return None


def load_window_state(path: Path) -> dict[str, Any]:
    """Load saved window geometry, clamped so it never spawns off-screen."""
    default: dict[str, Any] = {
        "width": DEFAULT_WIDTH,
        "height": DEFAULT_HEIGHT,
        "x": None,
        "y": None,
        "maximized": False,
    }
    if not path.is_file():
        return default
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return default
        width = max(MIN_WIDTH, int(raw.get("width", DEFAULT_WIDTH)))
        height = max(MIN_HEIGHT, int(raw.get("height", DEFAULT_HEIGHT)))
        x = int(raw["x"]) if isinstance(raw.get("x"), int | float) else None
        y = int(raw["y"]) if isinstance(raw.get("y"), int | float) else None
        maximized = bool(raw.get("maximized", False))
        bounds = _virtual_screen_bounds()
        if bounds is not None and x is not None and y is not None:
            left, top, right, bottom = bounds
            # keep at least the title bar on-screen if a monitor was unplugged
            if x + 120 < left or x > right - 120 or y < top - 20 or y > bottom - 80:
                x, y = None, None
        return {"width": width, "height": height, "x": x, "y": y, "maximized": maximized}
    except Exception:  # noqa: BLE001
        return default


def save_window_state(path: Path, state: dict[str, Any]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
        tmp.replace(path)
    except Exception:  # noqa: BLE001
        pass


def _window_hwnd(window: Any) -> int | None:
    if sys.platform != "win32":
        return None
    try:
        native = getattr(window, "native", None)
        handle = getattr(native, "Handle", None)
        if handle is not None:
            return int(handle.ToInt64())
    except Exception:  # noqa: BLE001
        pass
    return None


def apply_title_bar_theme(window: Any, dark: bool) -> bool:
    """Toggle Windows 10/11 immersive dark title bar on the pywebview window."""
    if sys.platform != "win32":
        return False
    hwnd = _window_hwnd(window)
    if not hwnd:
        return False
    value = ctypes.c_int(1 if dark else 0)
    dwmapi = ctypes.windll.dwmapi
    for attr in (20, 19):  # Windows 11 / 20H1+ (20), older Windows 10 (19)
        try:
            hr = dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(hwnd),
                ctypes.c_uint(attr),
                ctypes.byref(value),
                ctypes.sizeof(value),
            )
            if hr == 0:
                return True
        except Exception:  # noqa: BLE001
            continue
    return False


def _dialog_type(webview_mod: Any, name: str) -> Any:
    file_dialog = getattr(webview_mod, "FileDialog", None)
    if file_dialog is not None and hasattr(file_dialog, name):
        return getattr(file_dialog, name)
    legacy = {"OPEN": "OPEN_DIALOG", "FOLDER": "FOLDER_DIALOG", "SAVE": "SAVE_DIALOG"}[name]
    return getattr(webview_mod, legacy)


def _file_type_filters(extensions: list[str] | None) -> tuple[str, ...]:
    if not extensions:
        return ("All files (*.*)",)
    cleaned = [f"*.{ext.lstrip('.').strip()}" for ext in extensions if ext.strip()]
    if not cleaned:
        return ("All files (*.*)",)
    pattern = ";".join(cleaned)
    return (f"Supported files ({pattern})", "All files (*.*)")


def _first_dialog_path(result: Any) -> str | None:
    if not result:
        return None
    if isinstance(result, str):
        return result
    if isinstance(result, list | tuple) and result:
        return str(result[0])
    return None


class DesktopBridge:
    """Methods exposed to the bundled web UI via ``window.pywebview.api``."""

    def __init__(self, file_store: FileStore) -> None:
        self._file_store = file_store
        self._window: Any = None
        self._last_dir: str = str(Path.home())

    def attach(self, window: Any) -> None:
        self._window = window

    def pick_folder(self) -> str | None:
        if self._window is None:
            return None
        import webview

        chosen = _first_dialog_path(
            self._window.create_file_dialog(
                _dialog_type(webview, "FOLDER"),
                directory=self._last_dir,
            )
        )
        if chosen:
            self._last_dir = chosen
        return chosen

    def pick_file(self, extensions: list[str] | None = None) -> dict[str, Any] | None:
        if self._window is None:
            return None
        import webview

        chosen = _first_dialog_path(
            self._window.create_file_dialog(
                _dialog_type(webview, "OPEN"),
                directory=self._last_dir,
                allow_multiple=False,
                file_types=_file_type_filters(extensions),
            )
        )
        if not chosen:
            return None
        path = Path(chosen)
        if not path.is_file():
            return None
        self._last_dir = str(path.parent)
        return {"path": str(path), "name": path.name, "size": path.stat().st_size}

    def save_run_file(self, run_id: str, filename: str) -> str | None:
        if self._window is None:
            return None
        source = self._file_store.run_file(run_id, filename)
        if source is None:
            return None
        import webview

        ext = source.suffix.lstrip(".")
        filters = _file_type_filters([ext]) if ext else ("All files (*.*)",)
        dest = _first_dialog_path(
            self._window.create_file_dialog(
                _dialog_type(webview, "SAVE"),
                directory=self._last_dir,
                save_filename=source.name,
                file_types=filters,
            )
        )
        if not dest:
            return None
        dest_path = Path(dest)
        shutil.copy2(source, dest_path)
        self._last_dir = str(dest_path.parent)
        return str(dest_path)

    def save_text_file(self, default_name: str, content: str) -> str | None:
        if self._window is None:
            return None
        import webview

        ext = Path(default_name).suffix.lstrip(".")
        filters = _file_type_filters([ext]) if ext else ("All files (*.*)",)
        dest = _first_dialog_path(
            self._window.create_file_dialog(
                _dialog_type(webview, "SAVE"),
                directory=self._last_dir,
                save_filename=default_name,
                file_types=filters,
            )
        )
        if not dest:
            return None
        dest_path = Path(dest)
        dest_path.write_text(content, encoding="utf-8")
        self._last_dir = str(dest_path.parent)
        return str(dest_path)

    def open_run_folder(self, run_id: str) -> bool:
        folder = self._file_store.run_dir(run_id)
        if not folder.is_dir():
            return False
        if sys.platform == "win32":
            os.startfile(str(folder))  # noqa: S606
            return True
        return webbrowser.open(folder.as_uri())

    def open_external(self, url: str) -> bool:
        parsed = urlsplit(url)
        if parsed.scheme not in {"http", "https"}:
            return False
        return webbrowser.open(url)

    def set_title_bar_theme(self, dark: bool) -> bool:
        if self._window is None:
            return False
        return apply_title_bar_theme(self._window, bool(dark))


def _wait_for_server(base_url: str, thread: threading.Thread, timeout_s: float = 30.0) -> None:
    deadline = time.monotonic() + timeout_s
    health_url = f"{base_url}/health"
    while time.monotonic() < deadline:
        if not thread.is_alive():
            raise RuntimeError("The local margin-api server stopped before becoming ready.")
        try:
            with urllib.request.urlopen(health_url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except OSError:
            time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for margin-api at {health_url}.")


def _run_smoke_test(base_url: str) -> str:
    health = json.loads(urllib.request.urlopen(f"{base_url}/health", timeout=5).read())
    assert health.get("status") == "ok", f"unexpected /health payload: {health}"
    assert health.get("desktop") is True, f"expected desktop=True in /health: {health}"

    page_req = urllib.request.Request(f"{base_url}/", headers={"Accept": "text/html"})
    html = urllib.request.urlopen(page_req, timeout=5).read()
    assert b"<title>margin</title>" in html, "bundled UI index.html was not served"

    agents_payload = json.loads(urllib.request.urlopen(f"{base_url}/agents", timeout=5).read())
    ids = sorted(a["id"] for a in agents_payload.get("agents", []))
    errors = agents_payload.get("load_errors", {})
    assert not errors, f"agent load errors: {errors}"
    for expected in ("data-storyteller", "ai-code-detector", "commit-graph", "secret-leaks"):
        assert expected in ids, f"missing bundled agent {expected!r}; found {ids}"

    return (
        f"smoke-test ok: version={health.get('version')} "
        f"git_available={health.get('git_available')} desktop={health.get('desktop')} agents={ids}"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Launch the margin desktop app.")
    parser.add_argument(
        "--smoke-test",
        action="store_true",
        help="Start margin-api, verify UI and bundled agents, then exit without a window.",
    )
    parser.add_argument(
        "--smoke-test-out",
        type=Path,
        default=None,
        help="Optional path to write smoke-test output (useful for windowed console=False builds).",
    )
    args = parser.parse_args(argv)

    _ensure_stdio()
    _set_windows_app_id()
    ui_dir = _resolve_ui_dir()
    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    root = _desktop_root()

    settings = ApiSettings(
        host="127.0.0.1",
        port=port,
        ui_dir=str(ui_dir),
        files_dir=str(_desktop_files_dir()),
        history_path=str(root / "runs.db"),
        result_ttl_s=None,
        max_runs=500,
    )
    updates_dir = root / "updates"
    window_state_path = root / "window.json"
    active_window: list[Any] = []

    def launch_update_installer(installer_path: Path) -> None:
        creationflags = 0
        if sys.platform == "win32":
            creationflags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
        subprocess.Popen(
            [
                str(installer_path),
                "/SILENT",
                "/CLOSEAPPLICATIONS",
                "/RESTARTAPPLICATIONS",
            ],
            cwd=installer_path.parent,
            creationflags=creationflags,
            close_fds=True,
        )

        def close_soon() -> None:
            time.sleep(0.4)
            if active_window:
                try:
                    active_window[0].destroy()
                except Exception:  # noqa: BLE001
                    pass

        threading.Thread(target=close_soon, name="margin-update-exit", daemon=True).start()

    app = create_app(
        settings=settings,
        on_install_update=launch_update_installer if sys.platform == "win32" else None,
        updates_dir=updates_dir,
        desktop=True,
    )
    bridge = DesktopBridge(app.state.file_store)
    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=port,
        log_level="warning",
        log_config=None,
        access_log=False,
    )
    server = uvicorn.Server(config)
    # uvicorn installs signal handlers only on the main thread; disable them in our worker thread.
    server.install_signal_handlers = lambda: None  # type: ignore[method-assign]

    server_error: list[BaseException] = []

    def serve() -> None:
        try:
            server.run()
        except BaseException as exc:  # noqa: BLE001
            server_error.append(exc)

    thread = threading.Thread(target=serve, name="margin-api", daemon=True)
    thread.start()

    try:
        _wait_for_server(base_url, thread)
        if server_error:
            raise server_error[0]

        if args.smoke_test:
            summary = _run_smoke_test(base_url)
            if args.smoke_test_out is not None:
                args.smoke_test_out.write_text(summary + "\n", encoding="utf-8")
            else:
                print(summary)
            return 0

        import webview

        win_state = load_window_state(window_state_path)
        window = webview.create_window(
            "margin",
            base_url,
            js_api=bridge,
            width=win_state["width"],
            height=win_state["height"],
            x=win_state["x"],
            y=win_state["y"],
            maximized=win_state["maximized"],
            min_size=(MIN_WIDTH, MIN_HEIGHT),
            background_color="#000000",
            text_select=True,
        )
        active_window.append(window)
        bridge.attach(window)

        def on_shown() -> None:
            apply_title_bar_theme(window, dark=True)

        def on_resized(width: int, height: int) -> None:
            if not win_state["maximized"] and width >= MIN_WIDTH and height >= MIN_HEIGHT:
                win_state["width"] = int(width)
                win_state["height"] = int(height)

        def on_moved(x: int, y: int) -> None:
            if not win_state["maximized"]:
                win_state["x"] = int(x)
                win_state["y"] = int(y)

        def on_maximized() -> None:
            win_state["maximized"] = True

        def on_restored() -> None:
            win_state["maximized"] = False

        def on_closing() -> None:
            save_window_state(window_state_path, win_state)

        window.events.shown += on_shown
        window.events.resized += on_resized
        window.events.moved += on_moved
        window.events.maximized += on_maximized
        window.events.restored += on_restored
        window.events.closing += on_closing

        webview.start(gui="edgechromium" if sys.platform == "win32" else None)
        return 0
    except Exception as exc:  # noqa: BLE001
        if args.smoke_test:
            if args.smoke_test_out is not None:
                args.smoke_test_out.write_text(f"ERROR: {exc}\n", encoding="utf-8")
            print(f"smoke-test failed: {exc}", file=sys.stderr)
        else:
            _show_error("margin failed to start", str(exc))
        return 1
    finally:
        server.should_exit = True
        thread.join(timeout=5.0)


if __name__ == "__main__":
    raise SystemExit(main())
