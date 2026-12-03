# Changelog

All notable changes to this agent are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-03

### Added
- Initial experimental release of the Fine Print document reviewer (`fine-print`).
- Local ingestion for `.pdf` (via `pypdf`), `.docx` (safe stdlib XML/zip), `.txt`, `.md`, and
  `.html` files with section and page/paragraph tracking.
- Deterministic extraction of money amounts, dates, notice periods, durations, percentages, and
  governing law.
- Human-in-the-loop checkpoint (`ctx.ask`) to confirm document type (`employment`, `lease`,
  `freelance`, `nda`, `saas`, `general`), user perspective, and priorities.
- 27 deterministic clause rules covering flagged risks and checked protections, plus
  context-aware missing-protection checks and a prioritized pre-signing question checklist.
- Optional PII-redacted LLM plain-English notes with prompt-injection boundaries, citation and
  number validation, and clean fallback to built-in templates.
- Printable HTML review, copy-pasteable Markdown question checklist, and formula-safe terms CSV
  exports (`output_dir`).
