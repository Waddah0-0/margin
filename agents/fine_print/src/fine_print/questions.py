"""Human-in-the-loop checkpoint questions for confirming document type, side, and priorities."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from margin_core import Choice, Evidence, Question, RunContext

from fine_print.models import DocType

DOC_TYPE_LABELS: dict[DocType, str] = {
    "employment": "Job offer or employment agreement",
    "lease": "Apartment or property lease",
    "freelance": "Freelance, consulting, or SOW contract",
    "nda": "NDA or confidentiality agreement",
    "saas": "SaaS terms, vendor contract, or privacy policy",
    "general": "General contract, policy, or agreement",
}

_SIDE_CHOICES: dict[DocType, list[tuple[str, str, str]]] = {
    "employment": [
        (
            "employee",
            "Employee / candidate",
            "Flag clauses that restrict your pay, IP, or next job.",
        ),
        ("employer", "Employer / hiring side", "Review for enforceability and clarity."),
        ("signer", "Neutral reviewer", "Balanced summary without picking a side."),
    ],
    "lease": [
        ("tenant", "Tenant / renter", "Flag deposit traps, auto-renewals, fees, and entry rules."),
        ("landlord", "Landlord / property manager", "Check clarity and standard disclosures."),
        ("signer", "Neutral reviewer", "Balanced summary without picking a side."),
    ],
    "freelance": [
        (
            "contractor",
            "Freelancer / contractor",
            "Flag unpaid IP transfer, scope creep, and payment risk.",
        ),
        ("client", "Client / hiring company", "Review deliverables, IP, and exit clauses."),
        ("signer", "Neutral reviewer", "Balanced summary without picking a side."),
    ],
    "nda": [
        (
            "receiving",
            "Receiving party (signing someone else's NDA)",
            "Flag perpetual terms and missing carveouts.",
        ),
        ("disclosing", "Disclosing party (protecting your info)", "Check protection scope."),
        ("signer", "Neutral reviewer", "Balanced summary without picking a side."),
    ],
    "saas": [
        (
            "customer",
            "Customer / user",
            "Flag auto-renewals, data/AI training, and unilateral changes.",
        ),
        ("vendor", "Vendor / service provider", "Review balance and customer friction."),
        ("signer", "Neutral reviewer", "Balanced summary without picking a side."),
    ],
    "general": [
        (
            "signer",
            "Person signing / reviewing",
            "Flag traps, fees, lock-ins, and one-sided obligations.",
        ),
        ("drafter", "Party drafting / offering", "Review clarity and balance."),
    ],
}

SIDE_LABELS: dict[str, str] = {
    value: label for group in _SIDE_CHOICES.values() for value, label, _ in group
}

_DEFAULT_PRIORITIES: dict[DocType, list[str]] = {
    "employment": ["ip", "non_compete", "money", "renewal"],
    "lease": ["money", "renewal", "privacy"],
    "freelance": ["money", "ip", "renewal", "liability"],
    "nda": ["privacy", "non_compete", "liability"],
    "saas": ["renewal", "privacy", "money", "liability"],
    "general": ["money", "renewal", "ip", "liability"],
}


@dataclass(frozen=True)
class ReviewContext:
    doc_type: DocType
    party_side: str
    party_side_label: str
    priorities: list[str]


async def confirm_review_context(
    detected_type: DocType,
    indicators: list[str],
    ctx: RunContext,
    *,
    preset: dict[str, Any],
    assume_defaults: bool,
) -> ReviewContext:
    """Pause once via ``ctx.ask`` so the user can confirm document type, side, and focus areas."""
    side_options = _SIDE_CHOICES[detected_type]
    default_side = side_options[0][0]
    default_priorities = _DEFAULT_PRIORITIES[detected_type]

    evidence = (
        [
            Evidence(
                kind="term",
                location="document",
                detail=f"Matched terms in text: {', '.join(indicators)}",
            )
        ]
        if indicators
        else [
            Evidence(
                kind="term",
                location="document",
                detail="No single contract template dominated; defaulted to general review.",
            )
        ]
    )

    questions = [
        Question(
            id="doc_type",
            prompt="What kind of document is this?",
            detail="Shapes which missing protections and clauses matter most.",
            kind="choice",
            choices=[Choice(value=key, label=label) for key, label in DOC_TYPE_LABELS.items()],
            default=detected_type,
            section="Document",
            evidence=evidence,
        ),
        Question(
            id="side",
            prompt="Which side are you on?",
            detail="Tailors why flagged clauses matter and writes questions from your seat.",
            kind="choice",
            choices=[
                Choice(value=val, label=label, detail=detail) for val, label, detail in side_options
            ],
            default=default_side,
            section="Perspective",
        ),
        Question(
            id="priorities",
            prompt="What do you care most about catching?",
            detail="Matching categories are promoted to higher priority in the margin.",
            kind="multi_choice",
            choices=[
                Choice(value="money", label="Money, fees & payment terms"),
                Choice(value="renewal", label="Cancellation, auto-renewal & term changes"),
                Choice(value="ip", label="IP, side projects & content ownership"),
                Choice(value="non_compete", label="Non-compete & non-solicitation"),
                Choice(value="liability", label="Liability caps, indemnity & disputes"),
                Choice(value="privacy", label="Privacy, AI training & everyday rights"),
            ],
            default=default_priorities,
            required=False,
            section="Priorities",
        ),
    ]

    answers = await ctx.ask(
        questions,
        title="Confirm how to read this document",
        detail=(
            "Margin reads the document locally. Confirming your perspective keeps flags relevant "
            "and puts ready-to-send questions in your voice."
        ),
        preset=preset,
        assume_defaults=assume_defaults,
    )

    raw_type = answers["doc_type"].value
    doc_type: DocType = (
        raw_type if isinstance(raw_type, str) and raw_type in DOC_TYPE_LABELS else detected_type
    )

    raw_side = answers["side"].value
    party_side = str(raw_side) if isinstance(raw_side, str) and raw_side else default_side
    party_side_label = SIDE_LABELS.get(party_side, party_side.replace("_", " ").title())

    raw_prios = answers["priorities"].value
    priorities = (
        [str(v) for v in raw_prios] if isinstance(raw_prios, list) else list(default_priorities)
    )

    return ReviewContext(
        doc_type=doc_type,
        party_side=party_side,
        party_side_label=party_side_label,
        priorities=priorities,
    )
