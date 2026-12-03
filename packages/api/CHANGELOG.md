# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.1.7] - 2026-12-03

### Added
- Bundled web UI view for the Fine Print agent (`fine-print`): caveat banner, risk and protection counts, clickable extracted key-terms strip, annotated document with verbatim highlighted quotes beside margin notes, missing protections, and an interactive pre-signing checklist with one-click copy.
- Updated Secret Leaks remediation guidance for PyPI, npm, Hugging Face, SendGrid, Slack webhook, and Stripe webhook rules.

## [0.1.6] - 2026-12-01

### Added
- Persistent SQLite run history (`MARGIN_API_HISTORY_PATH`, `history.py`) so desktop runs survive restarts.
- `GET /health` reports `desktop` mode for native desktop integration.
- Interactive Data Chat endpoint (`POST /runs/{run_id}/chat`) running read-only DuckDB queries over a Data Storyteller run's cleaned CSV with LLM explanations and inline charts.
- Bundled web UI upgrades: Back/Forward navigation with section memory and double-click index reset, per-agent form draft persistence, `Ctrl+K` command palette, native Windows folder/file pickers & Save As / Open folder dialogs, interactive Three.js 3D Commit Graph + 3D File network, Activity timeline and search/filter controls, dedicated Secret Leaks triage UI, AI Code Detector folder-level rollups, per-chart SVG/PNG exports, and Data Chat panel.

## [0.1.5] - 2026-11-27

### Added
- `GET /health` reports `git_available`, and the bundled web UI shows a friendly banner when
  system `git` is missing — disabling only repository agents while keeping Data Storyteller
  usable.
- Auto-update support: `GET /updates` checks GitHub Releases (cached for 15 minutes, disabled
  with `MARGIN_DISABLE_UPDATE_CHECK=1`), and `POST /updates/install` downloads, SHA-256-verifies,
  and launches the Windows installer in desktop mode. The bundled web UI shows an **Update**
  button in the top bar with release notes on hover.

### Changed
- The bundled web UI's dark theme now uses true deep black (`#000000`).

## [0.1.3] - 2026-11-20

### Added
- `RunView.input`: the input as the caller sent it, without the run's own output folder.
  Sending it again repeats the run; the web UI uses it for "Run again".
- The bundled web UI names each browser tab after its page; a run's tab shows its progress or
  that it needs an answer.
- The bundled web UI has a view for the Commit Graph agent: the history drawn as a tree with
  notes in the margin, a replay slider, chapters, and findings or a file lit up on the tree.

### Changed
- The bundled web UI is redesigned around a ruled margin: notes on the left, content on the
  right, red for what was flagged and blue for what was checked.
- Result views load only when first shown.

### Fixed
- An upload named after a Windows device, such as `NUL` or `con.csv`, gets a `_` in front, so
  Windows saves it as a file instead of throwing it away.

## [0.1.2] - 2026-11-02

### Added
- Uploads: `POST /uploads?name=<file>` saves the request body as a file and returns its path,
  for an agent's input. Uploads have their own size limit, `MARGIN_API_MAX_UPLOAD_BYTES`
  (200 MB), and are deleted after the result TTL.
- Run files: an input field marked `"format": "output-dir"` and left empty gets a folder of
  the run's own. The run view lists what the run wrote there (`files`), and
  `GET /runs/{run_id}/files/{name}` downloads it. The folder goes when the run is forgotten.
- `MARGIN_API_FILES_DIR` sets where uploads and run files are kept (a temporary folder,
  removed on shutdown, when not set).
- The web UI uploads a file for an input field marked `"format": "file-path"` (drop it or
  choose it, on the agent page and in the home page launcher), and offers a run's files for
  download next to the JSON and Markdown exports.

### Security
- Requests that change something are refused with 403 if they come from another web page. CORS
  only hid the answer, so any site you visited could upload files. Requires FastAPI 0.132 or
  later, which also stops a page from starting a run with a JSON body and no `Content-Type`.
- `MARGIN_API_CORS_ORIGINS` is now empty by default. The UI the API serves itself is unaffected;
  to use the UI's dev server, add `http://localhost:3000` (see `ui/README.md`).
- An output folder can no longer be chosen over HTTP (422), so a caller can't write files
  elsewhere on the machine. Each run writes to its own folder.
- A `.env` in the current folder is no longer read, because it could open the server to the
  network. Name a file with `MARGIN_ENV_FILE`.

## [0.1.1] - 2026-10-29

### Added
- Runs can stop to ask a question. A run whose agent asks moves to the new `waiting` status,
  sends a `question` event and shows the questions in `GET /runs/{run_id}`;
  `POST /runs/{run_id}/answers` answers them. While waiting, a run gives its place in the
  queue to others, and it stops after `MARGIN_API_ANSWER_TIMEOUT_S` (an hour) without answers.
- `last_event` in the run view: the number of the latest event it already includes, so a
  client can tell replayed events from new ones.
- The web UI shows an agent's questions as a form on the run page, and every result lists
  the answers and who gave them.

### Changed
- `waiting` is a new run status. A client that lists every status must handle it.

### Fixed
- Opening a run page directly (a link or a reload) with the UI served by the API showed
  "Can't reach the API": the browser answered the UI's own request for the run with the
  cached page. Page loads now send `Vary: Accept` and `Cache-Control: no-cache`.

## [0.1.0] - 2026-10-21

### Added
- Background runs with live progress (server-sent events), queue positions and cancellation.
- Model settings over HTTP: provider, models, keys (never returned), live model lists and a connection test.
- The web UI, bundled in the package and served from the same address.
- Answers only to `localhost` by default (protects against DNS rebinding).
