# Changelog

All notable changes to this agent are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-03

### Added
- Initial experimental release of the Secret Leaks agent (`secret-leaks`), wired for PyPI.
- High-precision detection rules for AWS, GitHub, GitLab, Slack tokens and webhooks, Stripe live
  API keys and webhook secrets, Google, OpenAI, Anthropic, PyPI, npm, Hugging Face, and SendGrid
  tokens, PEM private key headers, credentialed database URLs, and generic quoted secret
  assignments.
- Shannon entropy and placeholder filtering, inline suppression (`# margin:ignore` and
  `pragma: allowlist secret`), and custom `allowlist_patterns` regex filtering across file paths,
  lines, and values.
- Always-on masking so raw secret values never appear in findings, output data, exports, or
  summaries.
- Workspace and bounded git commit-patch scanning (including historical secrets later deleted
  from `HEAD`, with clean partial-clone detection); local folders scan without system `git`.
- Exportable SARIF 2.1.0, formula-safe CSV, and printable HTML reports (`output_dir`).
