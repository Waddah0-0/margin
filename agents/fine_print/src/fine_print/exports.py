"""Exports for Fine Print: standalone printable HTML review, Markdown checklist, and terms CSV."""

from __future__ import annotations

import csv
import html
import re
from pathlib import Path
from typing import Any

from fine_print.models import FinePrintOutput, KeyTerm, MarginNote

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
_SAFE_STEM_RE = re.compile(r"[^A-Za-z0-9._-]+")


def safe_stem(filename: str) -> str:
    stem = Path(filename).stem
    cleaned = _SAFE_STEM_RE.sub("_", stem).strip("._-")
    return cleaned[:64] or "document"


def _csv_safe(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(_FORMULA_PREFIXES):
        return "'" + value
    return value


def _write_terms_csv(path: Path, terms: list[KeyTerm]) -> None:
    headers = ["id", "kind", "label", "value", "location", "section", "context"]
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(headers)
        for t in terms:
            writer.writerow(
                [
                    _csv_safe(t.id),
                    _csv_safe(t.kind),
                    _csv_safe(t.label),
                    _csv_safe(t.value),
                    _csv_safe(t.location),
                    _csv_safe(t.section or ""),
                    _csv_safe(t.context),
                ]
            )


def _write_checklist_md(path: Path, output: FinePrintOutput) -> None:
    meta = output.document
    lines: list[str] = [
        f"# Questions before signing — {meta.filename}",
        "",
        f"Reviewed as: **{meta.party_side_label}** · Type: `{meta.doc_type}` · "
        f"{meta.word_count:,} words",
        "",
        f"> {output.caveat}",
        "",
        output.summary_headline,
        "",
    ]
    if output.checklist:
        lines.append("## Questions and requested edits")
        lines.append("")
        for item in output.checklist:
            loc = f" (`{item.location}`)" if item.location else " (not in document)"
            tag = "HIGH" if item.priority == "high" else "MEDIUM"
            lines.append(f"- [ ] **[{tag}] {item.topic}**{loc}: {item.question}")
        lines.append("")
    else:
        lines.append("No high- or medium-priority questions were generated for this document.")
        lines.append("")

    if output.missing_protections:
        lines.append("## Standard protections not found in the text")
        lines.append("")
        for miss in output.missing_protections:
            lines.append(f"- **{miss.title}**: {miss.detail}")
        lines.append("")

    if output.key_terms:
        lines.append("## Key numbers, dates, and notice windows")
        lines.append("")
        lines.append("| Kind | Value | Location | Context |")
        lines.append("|---|---|---|---|")
        for term in output.key_terms[:40]:
            ctx = term.context.replace("|", "\\|").replace("\n", " ")
            lines.append(f"| {term.kind} | `{term.value}` | `{term.location}` | {ctx} |")
        lines.append("")

    path.write_text("\n".join(lines), encoding="utf-8")


_HTML_CSS = """
  body {
    margin:0; padding:36px 24px 72px;
    font-family:system-ui,-apple-system,Segoe UI,sans-serif;
    color:#111; background:#fff; line-height:1.55;
  }
  main { max-width:980px; margin:0 auto; }
  header { border-bottom:2px solid #111; padding-bottom:16px; margin-bottom:24px; }
  h1 { margin:0 0 6px; font-size:26px; }
  h2 { margin:32px 0 12px; font-size:17px; border-bottom:1px solid #e4e4e7; padding-bottom:6px; }
  .caveat {
    padding:10px 14px; border-left:3px solid #71717a; background:#fafafa;
    font-size:13px; color:#3f3f46; margin-bottom:20px;
  }
  .headline { font-family:Georgia,serif; font-size:18px; margin:12px 0 18px; }
  .meta {
    font-family:ui-monospace,Consolas,monospace; font-size:12.5px;
    color:#52525b; display:flex; flex-wrap:wrap; gap:14px;
  }
  .counts { display:flex; flex-wrap:wrap; gap:14px; margin:16px 0 24px; }
  .count {
    padding:10px 14px; border:1px solid #e4e4e7; border-radius:2px;
    font-family:ui-monospace,Consolas,monospace;
  }
  .count strong { font-size:20px; display:block; }
  .count.red strong { color:#b91c1c; }
  .count.blue strong { color:#1d4ed8; }
  .row {
    display:grid; grid-template-columns:220px 1fr; gap:20px;
    padding:14px 0; border-bottom:1px solid #f0f0f2;
  }
  .margin-col {
    border-right:1.5px solid #fca5a5; padding-right:16px; text-align:right;
  }
  .tag {
    display:inline-block; padding:2px 6px; border-radius:2px;
    font-family:ui-monospace,Consolas,monospace; font-size:11px; text-transform:uppercase;
  }
  .tag-red { background:#fee2e2; color:#b91c1c; }
  .tag-blue { background:#dbeafe; color:#1d4ed8; }
  .loc {
    font-family:ui-monospace,Consolas,monospace; font-size:11.5px;
    color:#71717a; margin-top:4px;
  }
  blockquote {
    margin:8px 0; padding:8px 12px; border-left:2px solid #d4d4d8;
    font-family:Georgia,serif; font-size:14px; background:#fafafa;
  }
  .why { font-size:13.5px; color:#3f3f46; margin:6px 0; }
  .ask {
    margin-top:8px; padding:8px 10px; border:1px solid #e4e4e7;
    font-size:13px; background:#fff;
  }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; vertical-align:top; padding:8px; border-bottom:1px solid #e4e4e7; }
  th { font-size:11px; color:#71717a; text-transform:uppercase; }
  code { font-family:ui-monospace,Consolas,monospace; font-size:12px; }
  .print-btn {
    float:right; padding:6px 12px; border:1px solid #111;
    background:#fff; cursor:pointer; border-radius:2px;
  }
  @media print { .print-btn { display:none; } }
  @media (max-width: 720px) {
    .row { grid-template-columns:1fr; }
    .margin-col {
      border-right:none; border-left:2px solid #fca5a5;
      padding-left:12px; text-align:left;
    }
  }
"""


def _render_note_html(note: MarginNote) -> str:
    esc = html.escape
    tone_cls = "tag-blue" if note.tone == "blue" else "tag-red"
    sev_label = "checked" if note.severity == "ok" else note.severity
    ask_html = (
        f'<div class="ask"><strong>Ask before signing:</strong> '
        f"{esc(note.suggested_question)}</div>"
        if note.suggested_question
        else ""
    )
    return (
        '<div class="row">'
        '<div class="margin-col">'
        f'<span class="tag {tone_cls}">{esc(note.margin_tag)}</span>'
        f'<div class="loc">{esc(sev_label)} · {esc(note.location)}</div>'
        "</div>"
        "<div>"
        f"<strong>{esc(note.title)}</strong>"
        f"<blockquote>“{esc(note.quote)}”</blockquote>"
        f"<p>{esc(note.explanation)}</p>"
        f'<p class="why">{esc(note.why_it_matters)}</p>'
        f"{ask_html}"
        "</div>"
        "</div>"
    )


def _write_review_html(path: Path, output: FinePrintOutput) -> None:
    esc = html.escape
    meta = output.document
    notes_html = (
        "".join(_render_note_html(n) for n in output.notes)
        if output.notes
        else "<p>No specific risk clauses or protections were matched.</p>"
    )

    missing_html = ""
    if output.missing_protections:
        items = "".join(
            "<li>"
            f"<strong>{esc(m.title)}</strong>: {esc(m.detail)}<br>"
            f"<em>Ask: {esc(m.suggested_question)}</em>"
            "</li>"
            for m in output.missing_protections
        )
        missing_html = f"<h2>Not mentioned in the text</h2><ul>{items}</ul>"

    terms_html = ""
    if output.key_terms:
        rows = "".join(
            "<tr>"
            f"<td><code>{esc(t.kind)}</code></td>"
            f"<td><strong>{esc(t.value)}</strong></td>"
            f"<td><code>{esc(t.location)}</code></td>"
            f"<td>{esc(t.context)}</td>"
            "</tr>"
            for t in output.key_terms[:50]
        )
        terms_html = (
            "<h2>Key numbers, dates, and notice windows</h2>"
            "<table><thead><tr><th>Kind</th><th>Value</th><th>Location</th><th>Context</th>"
            f"</tr></thead><tbody>{rows}</tbody></table>"
        )

    checklist_html = ""
    if output.checklist:
        items = "".join(
            "<li>"
            f"<strong>[{esc(c.priority.upper())}] {esc(c.topic)}</strong>"
            + (f" (<code>{esc(c.location)}</code>)" if c.location else "")
            + f": {esc(c.question)}"
            "</li>"
            for c in output.checklist
        )
        checklist_html = f"<h2>Questions to ask before signing</h2><ul>{items}</ul>"

    pages_span = f"<span>pages: {meta.pages}</span>" if meta.pages is not None else ""
    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Fine Print Review — {esc(meta.filename)}</title>
<style>{_HTML_CSS}</style>
</head>
<body>
<main>
  <header>
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
    <h1>Fine Print Review — {esc(meta.filename)}</h1>
    <div class="meta">
      <span>type: {esc(meta.doc_type)}</span>
      <span>perspective: {esc(meta.party_side_label)}</span>
      <span>format: {esc(meta.file_format)}</span>
      {pages_span}
      <span>words: {meta.word_count:,}</span>
      <span>writer: {esc(output.writer_mode)}</span>
    </div>
  </header>
  <div class="caveat">{esc(output.caveat)}</div>
  <p class="headline">{esc(output.summary_headline)}</p>
  <div class="counts">
    <div class="count red"><strong>{output.risk_counts.get("high", 0)}</strong>high risk</div>
    <div class="count"><strong>{output.risk_counts.get("medium", 0)}</strong>medium risk</div>
    <div class="count"><strong>{output.risk_counts.get("low", 0)}</strong>minor notes</div>
    <div class="count"><strong>{len(output.missing_protections)}</strong>missing protections</div>
    <div class="count blue">
      <strong>{output.risk_counts.get("checked", 0)}</strong>checked protections
    </div>
  </div>
  <h2>Notes in the margin</h2>
  {notes_html}
  {missing_html}
  {checklist_html}
  {terms_html}
</main>
</body>
</html>
"""
    path.write_text(doc, encoding="utf-8")


def write_reports(folder: str, output: FinePrintOutput) -> list[str]:
    """Write printable HTML review, Markdown checklist, and terms CSV into ``folder``."""
    out = Path(folder).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    stem = safe_stem(output.document.filename)

    html_path = out / f"{stem}.review.html"
    md_path = out / f"{stem}.checklist.md"
    csv_path = out / f"{stem}.terms.csv"

    _write_review_html(html_path, output)
    _write_checklist_md(md_path, output)
    _write_terms_csv(csv_path, output.key_terms)
    return [str(html_path), str(md_path), str(csv_path)]
