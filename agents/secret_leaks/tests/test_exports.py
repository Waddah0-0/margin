"""Tests for Secret Leaks SARIF, CSV, and HTML exports and non-git local scanning."""

from __future__ import annotations

import json
from pathlib import Path

from margin_core import RunContext
from secret_leaks import SecretLeaksAgent


async def test_secret_leaks_writes_sarif_csv_html_and_runs_without_git(tmp_path: Path) -> None:
    assert SecretLeaksAgent.requires_git is False

    repo = tmp_path / "plain_folder"
    repo.mkdir()
    # Synthetic AWS-like access key format (never a real secret)
    fake_key = "AKIA" + "IOSFODNN7EXAMPLE"
    (repo / "config.py").write_text(f'AWS_KEY = "{fake_key}"\n', encoding="utf-8")

    out = tmp_path / "out"
    result = await SecretLeaksAgent().execute(
        {"target": str(repo), "scan_git_history": False, "output_dir": str(out)},
        RunContext(),
    )
    assert result.status == "ok", result.error
    written = [Path(p).name for p in result.data["files"]]
    assert written == ["secrets.sarif.json", "secrets.csv", "secrets.report.html"]

    sarif = json.loads((out / "secrets.sarif.json").read_text(encoding="utf-8"))
    assert sarif["version"] == "2.1.0"
    assert sarif["runs"][0]["tool"]["driver"]["name"] == "margin secret-leaks"
    assert fake_key not in (out / "secrets.sarif.json").read_text(encoding="utf-8")
    assert fake_key not in (out / "secrets.csv").read_text(encoding="utf-8-sig")
    html_text = (out / "secrets.report.html").read_text(encoding="utf-8")
    assert "<!doctype html>" in html_text and fake_key not in html_text


async def test_secret_leaks_exports_populate_sarif_csv_and_html_with_real_findings(
    tmp_path: Path,
) -> None:
    repo = tmp_path / "app"
    repo.mkdir()
    # High-entropy synthetic keys assembled at runtime (never real credentials)
    aws_key = "AKIA" + "Q7M9K2P4L8N3R5X6"
    npm_tok = "npm_" + "9mK2pL7vR4wQ8nZ3xJ6bC1fH5gT0yU2aB4cD"
    (repo / "deploy.py").write_text(
        f'AWS_KEY = "{aws_key}"\nNPM_TOKEN = "{npm_tok}"\n',
        encoding="utf-8",
    )

    out = tmp_path / "exports"
    result = await SecretLeaksAgent().execute(
        {"target": str(repo), "scan_git_history": False, "output_dir": str(out)},
        RunContext(),
    )
    assert result.status == "ok", result.error
    assert result.data["total_matches"] == 2

    sarif_raw = (out / "secrets.sarif.json").read_text(encoding="utf-8")
    csv_raw = (out / "secrets.csv").read_text(encoding="utf-8-sig")
    html_raw = (out / "secrets.report.html").read_text(encoding="utf-8")

    sarif = json.loads(sarif_raw)
    assert len(sarif["runs"][0]["results"]) == 2
    assert {r["ruleId"] for r in sarif["runs"][0]["results"]} == {"aws_access_key", "npm_token"}
    assert "npm Access Tokens" in csv_raw
    assert "deploy.py:1" in html_raw
    assert "deploy.py:2" in html_raw
    for secret in (aws_key, npm_tok):
        assert secret not in sarif_raw
        assert secret not in csv_raw
        assert secret not in html_raw
