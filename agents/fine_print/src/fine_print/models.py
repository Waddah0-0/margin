"""Input and output models for the Fine Print document reviewer agent."""

from __future__ import annotations

from typing import Literal

from margin_core import AnswersInput
from pydantic import BaseModel, Field

ACCEPTED: tuple[str, ...] = (".pdf", ".docx", ".txt", ".md", ".html", ".htm")

DocType = Literal["employment", "lease", "freelance", "nda", "saas", "general"]
Severity = Literal["high", "medium", "low", "ok"]
Tone = Literal["red", "blue", "neutral"]
Category = Literal[
    "renewal",
    "money",
    "termination",
    "ip",
    "non_compete",
    "liability",
    "disputes",
    "privacy",
    "changes",
    "rights",
]
TermKind = Literal["money", "date", "duration", "notice", "percentage", "jurisdiction"]
FocusMode = Literal["all", "risks_only"]


class FinePrintInput(AnswersInput):
    """Input configuration for reviewing a contract, lease, offer, or policy."""

    document: str = Field(
        min_length=1,
        description="Path to a local PDF, Word (.docx), text, Markdown, or HTML document.",
        examples=["examples/sample_freelance_contract.txt"],
        json_schema_extra={"format": "file-path", "x-accept": list(ACCEPTED)},
    )
    use_llm: bool = Field(
        default=True,
        description=(
            "Use a model to write plain-English notes and questions. "
            "Works without one using built-in explanations."
        ),
        json_schema_extra={"x-prominent": True},
    )
    focus: FocusMode = Field(
        default="all",
        description=(
            "Show both flagged clauses and checked protections ('all'), "
            "or only flagged risks ('risks_only')."
        ),
        json_schema_extra={"x-prominent": True},
    )
    redact_personal_info: bool = Field(
        default=True,
        description=(
            "Strip emails, phone numbers, SSNs, and long account-like numbers before sending "
            "excerpts to a model."
        ),
    )
    max_clauses_for_llm: int = Field(
        default=16,
        ge=0,
        le=50,
        description="Maximum number of flagged clauses sent to the model for plain-English notes.",
    )
    output_dir: str | None = Field(
        default=None,
        description=(
            "Folder for exported reports (printable HTML review, Markdown checklist, terms CSV). "
            "Filled automatically in the web UI."
        ),
        json_schema_extra={"format": "output-dir"},
    )


class DocumentMeta(BaseModel):
    """Metadata describing the reviewed document and review perspective."""

    filename: str
    file_format: str
    pages: int | None = None
    word_count: int
    paragraph_count: int
    char_count: int
    reading_minutes: int
    detected_type: DocType
    doc_type: DocType
    party_side: str
    party_side_label: str
    priorities: list[str] = Field(default_factory=list)
    parties: list[str] = Field(default_factory=list)


class Clause(BaseModel):
    """One numbered paragraph or heading extracted from the document."""

    id: str
    index: int
    section: str | None = None
    page: int | None = None
    paragraph: int
    location: str
    text: str
    is_heading: bool = False


class KeyTerm(BaseModel):
    """One extracted figure, date, notice period, duration, percentage, or governing law."""

    id: str
    kind: TermKind
    label: str
    value: str
    clause_id: str
    location: str
    section: str | None = None
    context: str


class MarginNote(BaseModel):
    """One plain-English note anchored to a verbatim quote in a specific clause."""

    id: str
    rule_id: str
    category: Category
    severity: Severity
    tone: Tone
    title: str
    margin_tag: str
    clause_id: str
    location: str
    section: str | None = None
    quote: str
    explanation: str
    why_it_matters: str
    suggested_question: str | None = None
    source: Literal["rule", "model"] = "rule"
    priority_match: bool = False


class MissingProtection(BaseModel):
    """A common protection for this document type and side that was not found in the text."""

    id: str
    category: Category
    title: str
    detail: str
    suggested_question: str


class NegotiationItem(BaseModel):
    """One concrete question or edit to raise before signing."""

    id: str
    priority: Literal["high", "medium"]
    topic: str
    question: str
    clause_id: str | None = None
    location: str | None = None


class FinePrintOutput(BaseModel):
    """Structured review output returned in ``AgentResult.data``."""

    document: DocumentMeta
    caveat: str
    summary_headline: str
    risk_counts: dict[str, int]
    clauses: list[Clause]
    notes: list[MarginNote]
    key_terms: list[KeyTerm]
    missing_protections: list[MissingProtection]
    checklist: list[NegotiationItem]
    writer_mode: Literal["model", "template"] = "template"
    files: list[str] = Field(default_factory=list, description="Exported report files written.")
