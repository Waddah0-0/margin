"""Report exports for Secret Leaks: SARIF 2.1.0, formula-safe CSV, and printable HTML."""

from __future__ import annotations

import csv
import html
import json
from pathlib import Path
from typing import Any

from secret_leaks import __version__
from secret_leaks.models import SecretLeaksOutput, SecretMatchSummary, Severity

_SARIF_LEVEL: dict[Severity, str] = {
    "high": "error",
    "medium": "warning",
    "low": "note",
}

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def remediation_for(rule_id: str, source: str) -> str:
    """Actionable remediation hint based on the rule and whether the secret is in git history."""
    r = rule_id.lower()
    if "aws" in r:
        base = "Deactivate and delete the compromised IAM access key in AWS, then issue a new key."
    elif "github" in r or "ghp" in r or "gho" in r:
        base = "Revoke the token in GitHub Settings → Developer settings and generate a new one."
    elif "gitlab" in r:
        base = "Revoke the personal access token in GitLab Preferences → Access Tokens."
    elif "pypi" in r:
        base = "Remove the compromised token in PyPI Account Settings and create a scoped one."
    elif "npm" in r:
        base = "Revoke the access token in npm Access Tokens and generate a replacement."
    elif "huggingface" in r:
        base = "Revoke the access token in Hugging Face Settings → Access Tokens."
    elif "slack_webhook" in r:
        base = "Revoke and regenerate the incoming webhook URL in your Slack app settings."
    elif "stripe_webhook" in r:
        base = "Roll the webhook signing secret in the Stripe Developers → Webhooks dashboard."
    elif "sendgrid" in r:
        base = "Delete the leaked key in SendGrid Settings → API Keys and issue a new one."
    elif "openai" in r or "anthropic" in r or "stripe" in r or "slack" in r:
        base = "Revoke the leaked API key in the provider dashboard and use an env var instead."
    elif "pem" in r or "private_key" in r:
        base = "Revoke the associated certificate or SSH key and generate a fresh keypair."
    elif "db" in r or "postgres" in r or "mysql" in r or "mongo" in r or "database" in r:
        base = "Rotate the database credentials immediately and load the URL from env vars."
    else:
        base = "Rotate the credential immediately and load it from env vars or a secret manager."
    if source == "git_history":
        return f"{base} Rewrite history (e.g. git filter-repo) if the repo is shared."
    return base


def _csv_safe(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(_FORMULA_PREFIXES):
        return "'" + value
    return value


def _build_sarif(output: SecretLeaksOutput) -> dict[str, Any]:
    rules_by_id: dict[str, dict[str, Any]] = {}
    results: list[dict[str, Any]] = []

    for m in output.matches:
        if m.rule_id not in rules_by_id:
            rules_by_id[m.rule_id] = {
                "id": m.rule_id,
                "name": m.rule_name,
                "shortDescription": {"text": m.rule_name},
                "defaultConfiguration": {"level": _SARIF_LEVEL[m.severity]},
                "help": {"text": remediation_for(m.rule_id, m.source)},
            }
        region: dict[str, Any] = {"startLine": m.line or 1}
        msg = f"{m.rule_name} ({m.redacted_preview})"
        if m.source == "git_history" and m.commit_sha:
            msg += f" in commit {m.commit_sha[:10]} (in_head={m.in_head})"
        results.append(
            {
                "ruleId": m.rule_id,
                "level": _SARIF_LEVEL[m.severity],
                "message": {"text": msg},
                "locations": [
                    {
                        "physicalLocation": {
                            "artifactLocation": {"uri": m.file_path},
                            "region": region,
                        }
                    }
                ],
                "properties": {
                    "severity": m.severity,
                    "source": m.source,
                    "in_head": m.in_head,
                    "commit_sha": m.commit_sha,
                    "redacted_preview": m.redacted_preview,
                    "entropy": m.entropy,
                },
            }
        )

    return {
        "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
        "version": "2.1.0",
        "runs": [
            {
                "tool": {
                    "driver": {
                        "name": "margin secret-leaks",
                        "version": __version__,
                        "rules": list(rules_by_id.values()),
                    }
                },
                "results": results,
            }
        ],
    }


def _write_csv(path: Path, matches: list[SecretMatchSummary]) -> None:
    headers = [
        "severity",
        "rule_id",
        "rule_name",
        "source",
        "in_head",
        "file_path",
        "line",
        "commit_sha",
        "redacted_preview",
        "entropy",
        "remediation",
    ]
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(headers)
        for m in matches:
            writer.writerow(
                [
                    _csv_safe(m.severity),
                    _csv_safe(m.rule_id),
                    _csv_safe(m.rule_name),
                    _csv_safe(m.source),
                    "" if m.in_head is None else str(m.in_head),
                    _csv_safe(m.file_path),
                    "" if m.line is None else m.line,
                    _csv_safe(m.commit_sha or ""),
                    _csv_safe(m.redacted_preview),
                    "" if m.entropy is None else f"{m.entropy:.2f}",
                    _csv_safe(remediation_for(m.rule_id, m.source)),
                ]
            )


_REPORT_CSS = """
  body {
    margin:0; padding:36px 24px 64px;
    font-family:system-ui,-apple-system,Segoe UI,sans-serif;
    color:#111; background:#fff; line-height:1.5;
  }
  main { max-width:960px; margin:0 auto; }
  header { border-bottom:2px solid #111; padding-bottom:16px; margin-bottom:24px; }
  h1 { margin:0 0 6px; font-size:26px; }
  .meta {
    font-family:ui-monospace,Consolas,monospace; font-size:12.5px;
    color:#52525b; display:flex; flex-wrap:wrap; gap:14px;
  }
  .counts { display:flex; gap:16px; margin:16px 0 24px; }
  .count {
    padding:10px 14px; border:1px solid #e4e4e7; border-radius:2px;
    font-family:ui-monospace,Consolas,monospace;
  }
  .count strong { font-size:20px; display:block; }
  .sev {
    display:inline-block; padding:2px 6px; border-radius:2px;
    font-family:ui-monospace,Consolas,monospace; font-size:11.5px; text-transform:uppercase;
  }
  .sev-high { background:#fee2e2; color:#b91c1c; }
  .sev-medium { background:#f4f4f5; color:#27272a; }
  .sev-low { background:#f4f4f5; color:#71717a; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; vertical-align:top; padding:10px 8px; border-bottom:1px solid #e4e4e7; }
  th { font-size:11.5px; color:#71717a; text-transform:uppercase; }
  code { font-family:ui-monospace,Consolas,monospace; font-size:12px; }
  .muted { color:#71717a; font-size:12px; }
  .clean { padding:18px; border:1px solid #93c5fd; color:#1d4ed8; border-radius:2px; }
  .print-btn {
    float:right; padding:6px 12px; border:1px solid #111;
    background:#fff; cursor:pointer; border-radius:2px;
  }
  @media print { .print-btn { display:none; } }
"""


def _write_html(path: Path, output: SecretLeaksOutput) -> None:
    esc = html.escape
    rows = []
    for m in output.matches:
        loc = f"{m.file_path}:{m.line}" if m.line else m.file_path
        src = (
            f"commit {m.commit_sha[:10]}"
            if m.source == "git_history" and m.commit_sha
            else m.source
        )
        status = "Active in HEAD" if m.source == "workspace" or m.in_head else "Historical only"
        rows.append(
            "<tr>"
            f'<td><span class="sev sev-{esc(m.severity)}">{esc(m.severity)}</span></td>'
            f"<td><strong>{esc(m.rule_name)}</strong><br>"
            f'<span class="muted">{esc(remediation_for(m.rule_id, m.source))}</span></td>'
            f'<td><code>{esc(loc)}</code><br><span class="muted">{esc(src)} · {esc(status)}</span>'
            "</td>"
            f"<td><code>{esc(m.redacted_preview)}</code></td>"
            "</tr>"
        )

    table_html = (
        "<table><thead><tr>"
        "<th>Severity</th><th>Rule &amp; remediation</th>"
        "<th>Location</th><th>Redacted preview</th>"
        "</tr></thead><tbody>" + "".join(rows) + "</tbody></table>"
        if rows
        else '<p class="clean">No leaked secrets were detected in the scanned files or history.</p>'
    )

    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Secret Leaks Report — {esc(output.target)}</title>
<style>{_REPORT_CSS}</style>
</head>
<body>
<main>
  <header>
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
    <h1>Secret Leaks Report</h1>
    <div class="meta">
      <span>target: {esc(output.target)}</span>
      <span>files: {output.files_scanned:,}</span>
      <span>commits: {output.commits_scanned:,}</span>
    </div>
  </header>
  <div class="counts">
    <div class="count"><strong>{output.counts_by_severity.get("high", 0)}</strong>high</div>
    <div class="count"><strong>{output.counts_by_severity.get("medium", 0)}</strong>medium</div>
    <div class="count"><strong>{output.counts_by_severity.get("low", 0)}</strong>low</div>
    <div class="count"><strong>{output.workspace_matches}</strong>in files</div>
    <div class="count"><strong>{output.git_history_matches}</strong>git history</div>
  </div>
  {table_html}
</main>
</body>
</html>
"""
    path.write_text(doc, encoding="utf-8")


def write_reports(folder: str, output: SecretLeaksOutput) -> list[str]:
    """Write SARIF 2.1.0, CSV, and printable HTML reports into ``folder``."""
    out = Path(folder).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    sarif_path = out / "secrets.sarif.json"
    csv_path = out / "secrets.csv"
    html_path = out / "secrets.report.html"

    sarif_path.write_text(json.dumps(_build_sarif(output), indent=2), encoding="utf-8")
    _write_csv(csv_path, output.matches)
    _write_html(html_path, output)
    return [str(sarif_path), str(csv_path), str(html_path)]
