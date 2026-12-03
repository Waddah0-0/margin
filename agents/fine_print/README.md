# Fine Print

Reads a contract, lease, offer, or policy and puts plain-English notes in the margin.

> **Status: experimental.** Runs locally on PDF, Word (`.docx`), Markdown, plain text, and HTML
> documents, with a local model or with no model at all. Plain-English reading aid, not legal
> advice.

## What it does

Drop a lease, job offer, freelance agreement, NDA, vendor contract, or privacy policy and Fine
Print reads it locally on your computer. It pulls out every dollar figure, date, notice period,
duration, and governing law, asks which side you are on, flags one-sided or risky clauses in red
beside the exact quote, marks standard protections in blue, lists important protections missing
from the text, and builds a ready-to-send checklist of questions to ask before signing.

## How it works

1. Reads the local file (`.pdf`, `.docx`, `.txt`, `.md`, `.html`, `.htm`) and splits it into
   numbered, section-aware paragraphs with page and paragraph locations (`p. 2, ¶14`).
2. Deterministically extracts money amounts, dates, notice windows, durations, percentages, and
   governing law without calling a model.
3. Detects the document type (`employment`, `lease`, `freelance`, `nda`, `saas`, or `general`)
   and pauses once via `ctx.ask` so you can confirm the document type, which side you are on,
   and what matters most to you.
4. Runs deterministic clause rules for both flagged risks (auto-renewal, unilateral changes,
   broad IP assignment, IP before payment, non-compete, uncapped indemnity, arbitration,
   early-exit penalties, bonus clawbacks, AI data training, unlimited revisions, etc.) and
   checked protections (IP carveouts, liability caps, notice & cure windows, payment timelines,
   NDA carveouts, deposit return deadlines, data deletion rights). Every quote is verified
   verbatim against the source paragraph.
5. Checks for common protective clauses missing for your document type and perspective.
6. Optionally asks your configured local or hosted model (with emails, phone numbers, SSNs, and
   long account numbers redacted by default) to rewrite the top notes in tailored plain English.
   A validator rejects unknown note IDs, invented dollar figures or durations, and legal
   verdicts, falling back cleanly to built-in templates when needed or when no model is running.
7. When `output_dir` is set, writes a printable HTML review (`<stem>.review.html`), a
   copy-pasteable Markdown question checklist (`<stem>.checklist.md`), and a formula-safe CSV of
   extracted terms (`<stem>.terms.csv`).

## Input

| Field | Default | Meaning |
|---|---|---|
| `document` | required | Local path to a `.pdf`, `.docx`, `.txt`, `.md`, `.html`, or `.htm` file. The primary input. |
| `use_llm` | `true` | Use a model for tailored plain-English notes. Works without one using built-in explanations. |
| `focus` | `"all"` | Show both flagged risks and checked protections (`"all"`), or only flagged risks (`"risks_only"`). |
| `redact_personal_info` | `true` | Mask emails, phone numbers, SSNs, and long account-like numbers before sending excerpts to a model. |
| `max_clauses_for_llm` | `16` | Maximum number of flagged clauses sent to the model (`0` to `50`). |
| `output_dir` | empty | Folder for exported HTML, Markdown checklist, and terms CSV. Filled automatically in the web UI. |
| `answers` | `{}` | Preset answers for the confirmation checkpoint (`doc_type`, `side`, `priorities`). |
| `assume_defaults` | `false` | Skip interactive questions and record the auto-detected defaults as unconfirmed. |

## Output

`data` holds a `FinePrintOutput` with:

- `document`: filename, format, page/word/paragraph counts, reading time, confirmed `doc_type`,
  `party_side`, `priorities`, and detected `parties`.
- `caveat`: plain-language notice that the review is a reading aid, not legal advice.
- `summary_headline`, `risk_counts` (`high`, `medium`, `low`, `checked`), and `writer_mode`
  (`model` or `template`).
- `clauses`: numbered paragraphs from the document with section headers and page locations.
- `notes`: quote-anchored `MarginNote` entries with severity, tone (`red` or `blue`), verbatim
  quote, plain-English explanation, why it matters for your side, and suggested question.
- `key_terms`: extracted dollar amounts, dates, notice periods, durations, percentages, and
  governing law with exact locations.
- `missing_protections`: standard protections expected for your document type and side that were
  absent from the text.
- `checklist`: prioritized questions to ask before signing.
- `files`: exported report paths when `output_dir` is set.

`findings` contains every margin note and missing protection with verbatim quotes and locations
as evidence.

## Limits

- Not legal advice. Always consult a qualified attorney for high-stakes or complex agreements.
- Scanned image PDFs without a text layer cannot be read without OCR first; password-protected
  PDFs must be unlocked before running.
- Rule-based extraction catches common contract patterns, but unusual phrasing, cross-referenced
  addenda, or external URLs referenced in the text can be missed.
- Large files are bounded to 50 MB, 200 PDF pages, and 1,500 paragraphs; truncated runs report
  `partial` status with a warning.
- Document text is untrusted input. Excerpts sent to a model are wrapped in random delimiters
  and validated so the model cannot invent dollar amounts, durations, or fake citations.

## Usage

```bash
pip install margin-cli margin-fine-print
margin run fine-print lease.pdf
margin run fine-print offer.docx --set assume_defaults=true --set use_llm=false
margin run fine-print terms.txt --set output_dir=out --format markdown
```

```python
import asyncio

from fine_print import FinePrintAgent


async def main() -> None:
    result = await FinePrintAgent().execute(
        {"document": "contract.pdf", "assume_defaults": True, "use_llm": False}
    )
    print(result.summary)


asyncio.run(main())
```

## Development

This agent lives in the [margin](https://github.com/Waddah0-0/margin) monorepo, in
[`agents/fine_print`](https://github.com/Waddah0-0/margin/tree/main/agents/fine_print). If you
are reading this in its mirror repository, that copy is read-only: open issues and pull requests
in the main repository.

Run its tests with `uv run python -m pytest agents/fine_print`.
