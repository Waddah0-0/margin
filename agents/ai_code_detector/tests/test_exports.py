"""Tests for AI Code Detector HTML report export and since_ref diff filtering."""

from __future__ import annotations

import subprocess
from pathlib import Path

from ai_code_detector import AICodeDetector
from margin_core import RunContext


def _git(cwd: Path, *args: str) -> None:
    subprocess.run(
        ["git", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
    )


async def test_detector_writes_html_report_and_respects_since_ref(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init")
    _git(repo, "config", "user.email", "dev@example.com")
    _git(repo, "config", "user.name", "Dev")

    src = repo / "src"
    src.mkdir()
    (src / "old.py").write_text(
        "\n".join(f"def old_fn_{i}(x):\n    return x + {i}\n" for i in range(15)),
        encoding="utf-8",
    )
    _git(repo, "add", ".")
    _git(repo, "commit", "-m", "initial")

    (src / "new.py").write_text(
        "\n".join(f"def new_fn_{i}(x):\n    return x * {i + 1}\n" for i in range(15)),
        encoding="utf-8",
    )
    _git(repo, "add", ".")
    _git(repo, "commit", "-m", "added new module")

    out = tmp_path / "out"
    result = await AICodeDetector().execute(
        {
            "target": str(repo),
            "use_llm_judge": False,
            "since_ref": "HEAD~1",
            "output_dir": str(out),
        },
        RunContext(),
    )
    assert result.status == "ok", result.error
    scored_paths = [f["path"] for f in result.data["files"]]
    assert scored_paths == ["src/new.py"]
    assert [Path(p).name for p in result.data["files_written"]] == ["detector.report.html"]
    html_text = (out / "detector.report.html").read_text(encoding="utf-8")
    assert "<!doctype html>" in html_text
    assert "AI Code Detector Report" in html_text
    assert "src/new.py" in html_text
