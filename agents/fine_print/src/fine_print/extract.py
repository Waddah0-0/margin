"""Deterministic extraction of figures, dates, notice windows, document type, and PII redaction."""

from __future__ import annotations

import re

from fine_print.models import Clause, DocType, KeyTerm, TermKind

_MAX_KEY_TERMS = 120

_MONEY_RE = re.compile(
    r"(?<!\w)(?:(?:USD|EUR|GBP|CAD|AUD)\s*[\$€£]?\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?"
    r"|[\$€£]\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?"
    r"(?:\s*(?:million|billion|thousand|k|M))?"
    r"(?:\s*(?:/|per)\s*(?:hour|hr|day|week|month|mo|year|yr|annum|seat|user))?)\b",
    re.IGNORECASE,
)

_NOTICE_RE = re.compile(
    r"\b(\d{1,3}\s*(?:calendar\s+|business\s+|working\s+)?(?:days?|weeks?|months?)"
    r"(?:'s?|’s?)?\s+(?:prior\s+|advance\s+)?(?:written\s+)?notice"
    r"|within\s+\d{1,3}\s*(?:calendar\s+|business\s+|working\s+)?(?:days?|weeks?|months?)"
    r"|at\s+least\s+\d{1,3}\s*(?:calendar\s+|business\s+|working\s+)?(?:days?|weeks?|months?)\s+"
    r"(?:prior|before|in\s+advance))\b",
    re.IGNORECASE,
)

_DURATION_RE = re.compile(
    r"\b((?:initial\s+|renewal\s+|probationary\s+|vesting\s+|lock[- ]?in\s+)?(?:term|period)"
    r"\s+of\s+\d{1,3}\s*(?:days?|weeks?|months?|years?)"
    r"|for\s+(?:a\s+period\s+of\s+)?\d{1,3}\s*(?:days?|weeks?|months?|years?)"
    r"|\bnet[\s-]?\d{1,3}\b)",
    re.IGNORECASE,
)

_PERCENT_RE = re.compile(
    r"\b(\d{1,3}(?:\.\d{1,2})?%\s*(?:per\s+(?:month|year|annum)|late\s+fee|interest|annual|equity|commission|bonus)?)",
    re.IGNORECASE,
)

_MONTHS = (
    r"January|February|March|April|May|June|July|August|September|October|November|December|"
    r"Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?"
)
_DATE_RE = re.compile(
    rf"\b(?:(?:{_MONTHS})\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{4}}"
    rf"|\d{{1,2}}\s+(?:{_MONTHS})\s+\d{{4}}"
    r"|\d{4}-\d{2}-\d{2}"
    r"|\d{1,2}/\d{1,2}/20\d{2})\b"
)

_JURISDICTION_RE = re.compile(
    r"\b(?:governed\s+by(?:\s+and\s+construed\s+in\s+accordance\s+with)?\s+the\s+laws?\s+of\s+"
    r"(?:the\s+)?(?:State\s+of\s+|Commonwealth\s+of\s+)?([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,3})"
    r"|exclusive\s+jurisdiction\s+of\s+(?:the\s+)?(?:courts?\s+(?:of|in|located\s+in)\s+)?"
    r"([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,4}))",
    re.IGNORECASE,
)

_DOC_TYPE_SIGNALS: dict[DocType, tuple[tuple[str, int], ...]] = {
    "lease": (
        ("landlord", 4),
        ("tenant", 4),
        ("lessor", 3),
        ("lessee", 3),
        ("security deposit", 4),
        ("monthly rent", 4),
        ("leased premises", 4),
        ("premises", 2),
        ("sublease", 3),
        ("eviction", 3),
        ("utilities", 2),
        ("quiet enjoyment", 3),
    ),
    "employment": (
        ("employment agreement", 5),
        ("offer of employment", 5),
        ("at-will employment", 4),
        ("employee", 3),
        ("employer", 3),
        ("base salary", 4),
        ("annual salary", 4),
        ("vesting", 3),
        ("severance", 3),
        ("prior inventions", 3),
        ("stock options", 3),
        ("paid time off", 3),
    ),
    "freelance": (
        ("independent contractor", 5),
        ("statement of work", 5),
        ("consulting agreement", 5),
        ("freelance", 4),
        ("deliverables", 3),
        ("milestones", 3),
        ("contractor", 3),
        ("client", 2),
        ("work made for hire", 3),
        ("hourly rate", 3),
        ("invoice", 2),
    ),
    "nda": (
        ("non-disclosure agreement", 6),
        ("nondisclosure agreement", 6),
        ("confidentiality agreement", 5),
        ("disclosing party", 5),
        ("receiving party", 5),
        ("confidential information", 3),
        ("trade secret", 2),
        ("proprietary information", 2),
    ),
    "saas": (
        ("terms of service", 5),
        ("terms of use", 5),
        ("privacy policy", 5),
        ("subscription", 3),
        ("user content", 3),
        ("service level", 3),
        ("data processing", 3),
        ("personal data", 3),
        ("account", 2),
        ("platform", 2),
        ("software as a service", 4),
    ),
    "general": (),
}

_PARTY_BETWEEN_RE = re.compile(
    r"\bbetween\s+([A-Z][A-Za-z0-9&.,' \-]{2,60}?)\s*(?:\([^)]{2,40}\)\s*)?"
    r"and\s+([A-Z][A-Za-z0-9&.,' \-]{2,60}?)(?:\s*\([^)]{2,40}\)|[.,;\n])"
)

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
_PHONE_RE = re.compile(
    r"(?<!\d)(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)"
)
_LONG_ID_RE = re.compile(r"(?<![\$€£\d,])\b\d{9,19}\b")


def detect_doc_type(clauses: list[Clause]) -> tuple[DocType, list[str]]:
    """Guess the document type from keyword evidence across the text."""
    full = "\n".join(c.text for c in clauses).lower()
    scores: dict[DocType, int] = {t: 0 for t in _DOC_TYPE_SIGNALS}
    hits: dict[DocType, list[str]] = {t: [] for t in _DOC_TYPE_SIGNALS}

    for doc_type, weighted_terms in _DOC_TYPE_SIGNALS.items():
        for phrase, weight in weighted_terms:
            if phrase in full:
                scores[doc_type] += weight
                hits[doc_type].append(phrase)

    best_type: DocType = "general"
    best_score = 4  # require clear evidence before picking a specific type
    for doc_type, score in scores.items():
        if score > best_score:
            best_type = doc_type
            best_score = score

    return best_type, hits[best_type][:4]


def extract_parties(clauses: list[Clause]) -> list[str]:
    """Extract likely party names mentioned in the opening paragraphs."""
    intro = "\n".join(c.text for c in clauses[:12])
    found: list[str] = []
    for match in _PARTY_BETWEEN_RE.finditer(intro):
        for group in (match.group(1), match.group(2)):
            cleaned = " ".join(group.split()).strip(" ,.;:")
            if 2 <= len(cleaned) <= 60 and cleaned not in found:
                found.append(cleaned)
        if found:
            break
    return found[:4]


def _snippet(text: str, start: int, end: int, radius: int = 55) -> str:
    lo = max(0, start - radius)
    hi = min(len(text), end + radius)
    prefix = "…" if lo > 0 else ""
    suffix = "…" if hi < len(text) else ""
    return prefix + text[lo:hi].strip() + suffix


def _label_for_term(kind: TermKind, section: str | None) -> str:
    labels: dict[TermKind, str] = {
        "money": "Amount",
        "notice": "Notice window",
        "duration": "Duration / term",
        "percentage": "Rate / percentage",
        "date": "Date",
        "jurisdiction": "Governing law",
    }
    base = labels[kind]
    if section:
        short = section if len(section) <= 34 else section[:31].rstrip() + "…"
        return f"{base} ({short})"
    return base


def extract_key_terms(clauses: list[Clause]) -> list[KeyTerm]:
    """Extract money, dates, notice periods, durations, rates, and jurisdiction."""
    terms: list[KeyTerm] = []
    seen: set[tuple[TermKind, str, str]] = set()
    counter = 0

    def _add(
        kind: TermKind,
        value: str,
        clause: Clause,
        start: int,
        end: int,
    ) -> None:
        nonlocal counter
        cleaned = " ".join(value.split()).strip(" .,;:")
        if not cleaned:
            return
        dedupe_key = (kind, cleaned.lower(), clause.id)
        if dedupe_key in seen:
            return
        seen.add(dedupe_key)
        counter += 1
        terms.append(
            KeyTerm(
                id=f"T{counter:02d}",
                kind=kind,
                label=_label_for_term(kind, clause.section),
                value=cleaned,
                clause_id=clause.id,
                location=clause.location,
                section=clause.section,
                context=_snippet(clause.text, start, end),
            )
        )

    for clause in clauses:
        if len(terms) >= _MAX_KEY_TERMS:
            break
        text = clause.text

        for m in _MONEY_RE.finditer(text):
            _add("money", m.group(0), clause, m.start(), m.end())
        for m in _NOTICE_RE.finditer(text):
            _add("notice", m.group(0), clause, m.start(), m.end())
        for m in _DURATION_RE.finditer(text):
            _add("duration", m.group(0), clause, m.start(), m.end())
        for m in _PERCENT_RE.finditer(text):
            _add("percentage", m.group(0), clause, m.start(), m.end())
        for m in _DATE_RE.finditer(text):
            _add("date", m.group(0), clause, m.start(), m.end())
        for m in _JURISDICTION_RE.finditer(text):
            val = m.group(1) or m.group(2) or ""
            if val:
                _add("jurisdiction", val, clause, m.start(), m.end())

    return terms[:_MAX_KEY_TERMS]


def redact_pii(text: str) -> str:
    """Mask personal identifiers before sending clause excerpts to a language model."""
    out = _EMAIL_RE.sub("[EMAIL]", text)
    out = _SSN_RE.sub("[SSN]", out)
    out = _PHONE_RE.sub("[PHONE]", out)
    out = _LONG_ID_RE.sub("[ACCOUNT_NUMBER]", out)
    return out
