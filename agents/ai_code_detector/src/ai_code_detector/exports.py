"""Standalone printable HTML report export for AI Code Detector."""

from __future__ import annotations

import html
from pathlib import Path

from ai_code_detector.models import DetectorOutput

_REPORT_CSS = """
  body {
    margin:0; padding:36px 24px 64px;
    font-family:system-ui,-apple-system,Segoe UI,sans-serif;
    color:#111; background:#fff; line-height:1.55;
  }
  main { max-width:900px; margin:0 auto; }
  header { border-bottom:2px solid #111; padding-bottom:18px; margin-bottom:24px; }
  h1 { margin:0 0 8px; font-size:28px; }
  h2 { margin:28px 0 10px; font-size:18px; border-bottom:1px solid #e4e4e7; padding-bottom:6px; }
  .est {
    font-family:ui-monospace,Consolas,monospace; font-size:38px; font-weight:700; margin:6px 0;
  }
  .range { color:#52525b; font-size:14px; margin:0 0 12px; }
  .ruler {
    position:relative; height:10px; background:#e4e4e7; border-radius:2px; margin:10px 0 6px;
  }
  .band { position:absolute; top:0; bottom:0; background:#93c5fd; border-radius:2px; }
  .needle { position:absolute; top:-3px; bottom:-3px; width:3px; background:#111; }
  .caveat {
    padding:10px 12px; border-left:3px solid #71717a; background:#fafafa;
    font-size:13px; color:#3f3f46; margin:14px 0;
  }
  table { width:100%; border-collapse:collapse; font-size:13px; margin-top:8px; }
  th, td { text-align:left; padding:7px 8px; border-bottom:1px solid #e4e4e7; }
  th { font-size:11.5px; color:#71717a; text-transform:uppercase; }
  code { font-family:ui-monospace,Consolas,monospace; font-size:12px; }
  .hi { color:#b91c1c; font-weight:600; }
  .lo { color:#1d4ed8; font-weight:600; }
  .muted { color:#71717a; font-size:12.5px; }
  pre {
    margin:6px 0 14px; padding:10px 12px; background:#fafafa;
    border:1px solid #e4e4e7; border-radius:2px; overflow-x:auto;
    font-family:ui-monospace,Consolas,monospace; font-size:12px; line-height:1.45;
  }
  .print-btn {
    float:right; padding:6px 12px; border:1px solid #111;
    background:#fff; cursor:pointer; border-radius:2px;
  }
  @media print { .print-btn { display:none; } }
"""


def _folder_rollup(output: DetectorOutput) -> list[tuple[str, float, int, int]]:
    """Aggregate line-weighted AI likelihood by top-level directory."""
    buckets: dict[str, list[tuple[float, int]]] = {}
    for f in output.files:
        folder = f.path.split("/", 1)[0] + "/" if "/" in f.path else "(root)"
        score = f.judge.likelihood_ai if f.judge else f.probability
        buckets.setdefault(folder, []).append((score, max(1, f.lines)))
    rows: list[tuple[str, float, int, int]] = []
    for folder, items in buckets.items():
        total_lines = sum(lines for _, lines in items)
        weighted = sum(score * lines for score, lines in items) / max(1, total_lines)
        rows.append((folder, weighted, len(items), total_lines))
    return sorted(rows, key=lambda r: -r[1])


def write_html_report(folder: str, target: str, output: DetectorOutput) -> Path:
    """Write a standalone printable HTML report into ``folder``."""
    out = Path(folder).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    html_path = out / "detector.report.html"
    esc = html.escape

    lo, hi = output.estimate_range
    lo_pct, hi_pct = max(0.0, lo * 100), min(100.0, hi * 100)
    est_pct = max(0.0, min(100.0, output.estimate * 100))

    reasons_html = (
        "<ul>" + "".join(f"<li>{esc(r)}</li>" for r in output.confidence_reasons) + "</ul>"
        if output.confidence_reasons
        else ""
    )

    markers_html = ""
    if output.metadata_markers:
        items = "".join(
            f"<li><strong>{esc(m.tool)}</strong> ({esc(m.kind)}): "
            f"{esc(m.detail)} <code>{esc(m.location)}</code></li>"
            for m in output.metadata_markers[:20]
        )
        markers_html = f"<h2>Metadata markers (reported, not scored)</h2><ul>{items}</ul>"

    rollup = _folder_rollup(output)
    folder_rows = "".join(
        f"<tr><td><code>{esc(folder)}</code></td>"
        f'<td class="{"hi" if avg >= 0.65 else "lo" if avg <= 0.35 else ""}">{avg:.2f}</td>'
        f"<td>{count}</td><td>{lines:,}</td></tr>"
        for folder, avg, count, lines in rollup[:25]
    )

    ranked_files = sorted(
        output.files,
        key=lambda f: -(f.judge.likelihood_ai if f.judge else f.probability),
    )
    file_rows_list = []
    for f in ranked_files[:50]:
        score = f.judge.likelihood_ai if f.judge else f.probability
        cls = "hi" if score >= 0.65 else "lo" if score <= 0.35 else ""
        src = "model + signals" if f.judge else "signals only"
        file_rows_list.append(
            f"<tr><td><code>{esc(f.path)}</code></td>"
            f"<td>{esc(f.language or '')}</td>"
            f"<td>{f.lines:,}</td>"
            f'<td class="{cls}">{score:.2f}</td>'
            f"<td>{src}</td></tr>"
        )
    file_rows = "".join(file_rows_list)

    excerpts_html = ""
    if output.excerpts:
        blocks = []
        for ex in output.excerpts[:10]:
            notes = "".join(
                f"<li><strong>[{esc(m.side)}]</strong> L{m.line_start}–{m.line_end}: "
                f"{esc(m.note)}</li>"
                for m in ex.marks[:6]
            )
            code_lines = []
            for hunk in ex.hunks[:2]:
                for offset, line in enumerate(hunk.lines[:16]):
                    code_lines.append(f"{hunk.start_line + offset:4d} | {line}")
            blocks.append(
                f"<h3><code>{esc(ex.path)}</code></h3>"
                f"<ul>{notes}</ul>"
                f"<pre>{esc(chr(10).join(code_lines))}</pre>"
            )
        excerpts_html = f"<h2>Highlighted code excerpts</h2>{''.join(blocks)}"

    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>AI Code Detector Report — {esc(target)}</title>
<style>{_REPORT_CSS}</style>
</head>
<body>
<main>
  <header>
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
    <h1>AI Code Detector Report</h1>
    <p class="muted">Target: <code>{esc(target)}</code> · {esc(output.methodology_version)}</p>
    <div class="est">{output.estimate:.2f}</div>
    <p class="range">
      Plausible range: <strong>{lo:.2f}</strong> to <strong>{hi:.2f}</strong> ·
      Confidence: <strong>{esc(output.confidence)}</strong> ·
      {output.files_analyzed:,} files scored, {output.files_skipped:,} skipped
    </p>
    <div class="ruler">
      <div class="band" style="left:{lo_pct:.1f}%;width:{max(1.0, hi_pct - lo_pct):.1f}%"></div>
      <div class="needle" style="left:{est_pct:.1f}%"></div>
    </div>
    {reasons_html}
    <p class="caveat">
      This is an estimate, not proof. Clean human code can look machine-made, and edited AI code
      can look human. Use it to start a conversation, never as the sole basis for accusing anyone.
    </p>
  </header>
  {markers_html}
  <h2>Folder summary ({len(rollup)})</h2>
  <table>
    <thead><tr><th>Folder</th><th>Weighted score</th><th>Files</th><th>Lines</th></tr></thead>
    <tbody>{folder_rows}</tbody>
  </table>
  <h2>Files by score (top {min(50, len(ranked_files))} of {len(ranked_files)})</h2>
  <table>
    <thead><tr><th>File</th><th>Language</th><th>Lines</th><th>Score</th><th>Source</th></tr></thead>
    <tbody>{file_rows}</tbody>
  </table>
  {excerpts_html}
</main>
</body>
</html>
"""
    html_path.write_text(doc, encoding="utf-8")
    return html_path
