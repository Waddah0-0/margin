"""Deterministic clause analysis rules, missing-protection checks, and checklist builder."""

from __future__ import annotations

import re
from dataclasses import dataclass

from fine_print.models import (
    Category,
    Clause,
    DocType,
    DocumentMeta,
    MarginNote,
    MissingProtection,
    NegotiationItem,
    Severity,
    Tone,
)

CAVEAT_TEXT = (
    "Plain-English reading aid, not legal advice. Every note points to an exact clause in your "
    "document; check high-stakes agreements with a qualified lawyer before signing."
)

_SEVERITY_RANK: dict[Severity, int] = {"high": 3, "medium": 2, "low": 1, "ok": 0}
_MAX_HITS_PER_RULE = 3
_DRAFTER_SIDES = frozenset({"employer", "landlord", "client", "vendor", "disclosing", "drafter"})


@dataclass(frozen=True)
class _ClauseRule:
    rule_id: str
    category: Category
    severity: Severity
    tone: Tone
    title: str
    margin_tag: str
    pattern: re.Pattern[str]
    explanation: str
    why_signer: str
    why_drafter: str
    question: str | None = None
    exclude: re.Pattern[str] | None = None
    doc_types: tuple[DocType, ...] | None = None


_RULES: tuple[_ClauseRule, ...] = (
    # ---- Flagged risks (red) ------------------------------------------------------------
    _ClauseRule(
        rule_id="auto_renewal",
        category="renewal",
        severity="high",
        tone="red",
        title="Automatic renewal",
        margin_tag="Auto-renews",
        pattern=re.compile(
            r"\b(?:automatically\s+renew(?:s|ed|ing)?|auto[- ]?renew(?:al|s)?|"
            r"evergreen\s+term|successive\s+(?:annual|monthly|one[- ]year|twelve[- ]month)\s+terms?"
            r"\s+unless\s+(?:either\s+party|you|tenant|customer)\s+(?:gives?|provides?)\s+"
            r"(?:written\s+)?notice)\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:does\s+not|shall\s+not|will\s+not|no)\s+automatically\s+renew\b",
            re.IGNORECASE,
        ),
        explanation=(
            "This agreement renews on its own for another term unless you cancel in writing before "
            "the notice deadline."
        ),
        why_signer=(
            "Missing the opt-out window locks you into another full billing cycle or lease term."
        ),
        why_drafter=(
            "Check that the renewal notice window complies with local auto-renewal disclosure laws."
        ),
        question=(
            "Can we switch renewal to written opt-in, or add a reminder before the cancellation "
            "window closes?"
        ),
    ),
    _ClauseRule(
        rule_id="unilateral_change",
        category="changes",
        severity="high",
        tone="red",
        title="One-sided changes to terms or pricing",
        margin_tag="Unilateral changes",
        pattern=re.compile(
            r"\b(?:(?:may|reserves?\s+the\s+right\s+to)\s+(?:modify|amend|change|update|revise)\s+"
            r"(?:this\s+agreement|these\s+terms|the\s+(?:fees|pricing|rates|policy|rules))"
            r"(?:\s+at\s+any\s+time|\s+in\s+its\s+sole\s+discretion|\s+without\s+(?:prior\s+)?notice)?|"
            r"continued\s+use\s+(?:constitutes?|means)\s+acceptance\s+of\s+"
            r"(?:any\s+|the\s+)?(?:changes|modified|updated))",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:mutual\s+written\s+consent|signed\s+by\s+both\s+parties)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "One party can change terms, rules, or prices later without getting a fresh signature."
        ),
        why_signer=(
            "You could be bound to higher prices or worse terms simply by continuing to use the "
            "service or staying under the agreement."
        ),
        why_drafter=(
            "Make sure material changes give advance written notice and an exit right so the "
            "clause holds up."
        ),
        question=(
            "Can material changes require 30 days' advance notice and allow me to cancel for a "
            "prorated refund if I disagree?"
        ),
    ),
    _ClauseRule(
        rule_id="broad_ip_assignment",
        category="ip",
        severity="high",
        tone="red",
        title="Broad intellectual property assignment",
        margin_tag="Broad IP claim",
        pattern=re.compile(
            r"\b(?:hereby\s+assigns?|irrevocably\s+assigns?|sole\s+and\s+exclusive\s+property)\b"
            r"[^.]{0,180}\b(?:all\s+inventions|all\s+intellectual\s+property|whether\s+or\s+not\s+"
            r"(?:during\s+working\s+hours|conceived|related)|"
            r"any\s+and\s+all\s+(?:works|ideas|code|inventions))\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:prior\s+inventions|excluded\s+inventions|"
            r"personal\s+time\s+without\s+company\s+resources|upon\s+full\s+payment)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "This clause transfers broad ownership of ideas, code, or inventions you create—"
            "possibly even side projects or prior work."
        ),
        why_signer=(
            "Without a carveout for prior projects and off-hours work, the other party could claim "
            "ownership of your personal tools, open-source code, or side business."
        ),
        why_drafter=(
            "Confirm whether an Exhibit A prior-inventions schedule should be attached to avoid "
            "disputes."
        ),
        question=(
            "Can we limit IP assignment strictly to work created for this role/project and add an "
            "exhibit excluding my prior and off-hours personal projects?"
        ),
    ),
    _ClauseRule(
        rule_id="work_for_hire_unpaid",
        category="ip",
        severity="high",
        tone="red",
        title="IP transfers before payment is complete",
        margin_tag="IP before payment",
        doc_types=("freelance", "general"),
        pattern=re.compile(
            r"\b(?:work\s+made\s+for\s+hire|assigns?\s+all\s+right,?\s+title,?\s+and\s+interest\s+in\s+"
            r"(?:the\s+)?(?:deliverables|work\s+product))\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:upon\s+(?:receipt\s+of\s+)?full\s+payment|conditioned\s+on\s+payment|"
            r"once\s+paid\s+in\s+full)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Ownership of your deliverables transfers immediately, even if an invoice has not been "
            "paid yet."
        ),
        why_signer=(
            "If the client delays or refuses payment, you lose copyright leverage over the work "
            "you delivered."
        ),
        why_drafter=(
            "Standard freelance practice ties final IP assignment to receipt of full payment."
        ),
        question=(
            "Can we make final IP transfer conditional on receipt of full payment for the "
            "corresponding deliverables?"
        ),
    ),
    _ClauseRule(
        rule_id="non_compete",
        category="non_compete",
        severity="high",
        tone="red",
        title="Non-compete restriction",
        margin_tag="Non-compete",
        pattern=re.compile(
            r"\b(?:non[- ]?compet(?:e|ition)|shall\s+not\s+(?:directly\s+or\s+indirectly\s+)?"
            r"(?:compete|engage\s+in\s+any\s+(?:competing|similar)\s+business|"
            r"work\s+for\s+(?:any|a)\s+competitor))\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:no\s+non[- ]?compete|not\s+subject\s+to\s+a\s+non[- ]?compete)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Restricts you from working for competitors or starting a similar business during "
            "and/or after this agreement."
        ),
        why_signer=(
            "A broad non-compete can block your next job or freelance clients for months or years "
            "after you leave."
        ),
        why_drafter=(
            "Non-competes are restricted or void in several jurisdictions; confirm scope and "
            "duration are narrowly tailored."
        ),
        question=(
            "Can we remove the non-compete and rely on confidentiality and non-solicitation "
            "instead, or narrow it to named direct competitors?"
        ),
    ),
    _ClauseRule(
        rule_id="non_solicit",
        category="non_compete",
        severity="medium",
        tone="red",
        title="Non-solicitation clause",
        margin_tag="Non-solicitation",
        pattern=re.compile(
            r"\b(?:non[- ]?solicit(?:ation)?|shall\s+not\s+(?:directly\s+or\s+indirectly\s+)?"
            r"solicit\s+(?:any\s+)?(?:employees?|contractors?|clients?|customers?))\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Stops you from recruiting coworkers or approaching the other party's clients after "
            "the relationship ends."
        ),
        why_signer=(
            "Check how long it lasts and whether it unfairly blocks clients who reach out to you "
            "on their own or respond to public job postings."
        ),
        why_drafter=(
            "Confirm the duration (often 6–12 months) and standard carveouts for general job ads."
        ),
        question=(
            "Can we cap non-solicitation at 12 months and exclude general job postings or people "
            "who contact me unsolicited?"
        ),
    ),
    _ClauseRule(
        rule_id="uncapped_indemnity",
        category="liability",
        severity="high",
        tone="red",
        title="Broad or uncapped indemnification",
        margin_tag="Uncapped indemnity",
        pattern=re.compile(
            r"\b(?:indemnify,?\s+defend,?\s+and\s+hold\s+harmless|indemnify\s+and\s+hold\s+harmless)"
            r"[^.]{0,180}\b(?:any\s+and\s+all\s+(?:claims|losses|damages|liabilities)|"
            r"without\s+limitation|arising\s+(?:out\s+of|from)\s+(?:your|contractor|tenant|customer))\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:mutually\s+indemnify|each\s+party\s+shall\s+indemnify|"
            r"subject\s+to\s+the\s+liability\s+cap)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Requires you to pay the other side's legal defense costs and damages for a wide range "
            "of claims, with no stated dollar ceiling."
        ),
        why_signer=(
            "An uncapped one-sided indemnity can expose you to legal bills far larger than the "
            "entire value of the contract."
        ),
        why_drafter=(
            "Consider making indemnity mutual and tying it to direct third-party claims or the "
            "liability cap."
        ),
        question=(
            "Can we cap indemnification at the total fees paid under this agreement and limit it "
            "to third-party claims caused by gross negligence or willful misconduct?"
        ),
    ),
    _ClauseRule(
        rule_id="mandatory_arbitration",
        category="disputes",
        severity="medium",
        tone="red",
        title="Mandatory arbitration or class-action waiver",
        margin_tag="Forced arbitration",
        pattern=re.compile(
            r"\b(?:binding\s+arbitration|mandatory\s+arbitration|waiv(?:e|es|ing)\s+(?:any\s+|the\s+)?"
            r"(?:right\s+to\s+(?:a\s+)?(?:jury\s+trial|class\s+action|participate\s+in\s+a\s+class))|"
            r"class[- ]?action\s+waiver)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Disputes must go through private arbitration instead of public court, and you may "
            "waive the right to a jury trial or class action."
        ),
        why_signer=(
            "Arbitration can limit discovery and appeal rights, and filing fees can be steep "
            "unless the company pays them."
        ),
        why_drafter=(
            "Ensure any small-claims court exception and opt-out window are stated clearly."
        ),
        question=(
            "Is there an opt-out window for mandatory arbitration, or can we keep small-claims "
            "court and local courts available?"
        ),
    ),
    _ClauseRule(
        rule_id="unilateral_termination",
        category="termination",
        severity="high",
        tone="red",
        title="Termination without cause or notice",
        margin_tag="Instant termination",
        pattern=re.compile(
            r"\b(?:(?:company|client|vendor|landlord|provider)\s+may\s+terminate\s+"
            r"(?:this\s+agreement|your\s+access|your\s+account)\s+"
            r"(?:at\s+any\s+time\s+)?(?:without\s+(?:prior\s+)?notice|immediately\s+for\s+any\s+reason|"
            r"for\s+convenience\s+without\s+(?:notice|penalty|payment))|"
            r"terminate\s+(?:immediately\s+)?without\s+cause\s+or\s+notice)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "The other party can end this agreement immediately without giving a reason or advance "
            "notice."
        ),
        why_signer=(
            "You could lose income, housing, or access overnight without time to transition or "
            "recover work already done."
        ),
        why_drafter=(
            "Clarify what happens to work in progress, accrued pay, or prepaid fees on termination."
        ),
        question=(
            "Can both sides have at least 14–30 days' written notice for termination without "
            "cause, with payment guaranteed for all work completed up to the end date?"
        ),
    ),
    _ClauseRule(
        rule_id="early_termination_penalty",
        category="money",
        severity="high",
        tone="red",
        title="Early-exit fee or accelerated balance",
        margin_tag="Early-exit penalty",
        pattern=re.compile(
            r"\b(?:early\s+termination\s+fee|liquidated\s+damages|"
            r"remaining\s+(?:balance|rent|payments?|fees?)\s+(?:for\s+the\s+(?:entire|remaining)\s+term\s+)?"
            r"(?:shall\s+become\s+)?immediately\s+due|accelerated\s+(?:rent|payments?))\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Ending the agreement early triggers a penalty fee or makes the entire remaining term "
            "due at once."
        ),
        why_signer=(
            "If your plans change, leaving early could cost thousands even after you stop using "
            "the space or service."
        ),
        why_drafter=(
            "Verify that early-exit fees reflect a reasonable estimate of actual damages."
        ),
        question=(
            "Can we cap any early-termination fee (for example at one month's fee) and waive it "
            "if I exit due to a breach or relocation?"
        ),
    ),
    _ClauseRule(
        rule_id="no_refunds",
        category="money",
        severity="medium",
        tone="red",
        title="Non-refundable fees or deposits",
        margin_tag="No refunds",
        pattern=re.compile(
            r"\b(?:all\s+(?:fees|payments|charges)\s+are\s+non[- ]?refundable|"
            r"non[- ]?refundable\s+(?:deposit|fee|retainer|payment)|"
            r"no\s+(?:prorated\s+)?refunds?\s+(?:will\s+be\s+)?(?:issued|provided|given))\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:refundable\s+security\s+deposit|unless\s+terminated\s+for\s+cause)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Money paid upfront will not be returned if you cancel early or the project stops."
        ),
        why_signer=(
            "If the other party underdelivers or changes terms mid-cycle, you may not get unused "
            "prepaid money back."
        ),
        why_drafter=(
            "Consider allowing prorated refunds when termination is due to your breach or material "
            "term changes."
        ),
        question=(
            "If the agreement ends early because of a material change or breach on your side, "
            "will unused prepaid fees be refunded pro rata?"
        ),
    ),
    _ClauseRule(
        rule_id="late_fee_interest",
        category="money",
        severity="medium",
        tone="red",
        title="Late fees or compounding interest",
        margin_tag="Late fee / interest",
        pattern=re.compile(
            r"\b(?:late\s+(?:fee|charge|penalty)\s+of\s+[\$€£\d]|"
            r"interest\s+(?:at\s+the\s+rate\s+of|of)\s+\d+(?:\.\d+)?%\s*(?:per\s+month|monthly|per\s+annum)|"
            r"past[- ]due\s+(?:amounts?|balances?)\s+(?:will|shall)\s+accrue)\b",
            re.IGNORECASE,
        ),
        explanation=("Overdue payments trigger an automatic late fee or monthly interest charge."),
        why_signer=(
            "Check whether there is a grace period (like 5 days) and that the percentage isn't "
            "excessive (1.5%/month is 18%/year)."
        ),
        why_drafter=(
            "Confirm the late fee and grace period match state caps (especially for residential "
            "leases)."
        ),
        question=(
            "Is there a 5-day grace period before late fees apply, and can late fees be waived "
            "for disputed invoices?"
        ),
    ),
    _ClauseRule(
        rule_id="clawback_repayment",
        category="money",
        severity="high",
        tone="red",
        title="Bonus, relocation, or training repayment clawback",
        margin_tag="Repayment clawback",
        doc_types=("employment", "general"),
        pattern=re.compile(
            r"\b(?:repay|reimburse|claw\s*back|forfeit)\s+(?:the\s+|any\s+|all\s+)?"
            r"(?:signing\s+bonus|sign[- ]on\s+bonus|relocation\s+(?:allowance|expenses|bonus)|"
            r"tuition|training\s+costs?)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "If you leave before a set time, you must pay back part or all of a signing bonus, "
            "relocation stipend, or training cost."
        ),
        why_signer=(
            "Check whether repayment is prorated by months worked, whether taxes are accounted "
            "for, and whether it still applies if you are laid off."
        ),
        why_drafter=(
            "Make sure clawbacks apply only to voluntary resignation or termination for cause, "
            "and prorate monthly."
        ),
        question=(
            "Is the repayment prorated monthly and waived completely if I am terminated without "
            "cause or laid off?"
        ),
    ),
    _ClauseRule(
        rule_id="landlord_entry_no_notice",
        category="rights",
        severity="high",
        tone="red",
        title="Unrestricted landlord entry",
        margin_tag="Entry without notice",
        doc_types=("lease", "general"),
        pattern=re.compile(
            r"\b(?:landlord|lessor|owner)\s+(?:may|shall\s+have\s+the\s+right\s+to)\s+enter\s+"
            r"(?:the\s+)?(?:premises|property|unit|apartment)\s+"
            r"(?:at\s+any\s+time(?:\s+without\s+(?:prior\s+)?notice)?|without\s+notice)\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:24\s+hours?|48\s+hours?|advance\s+(?:written\s+)?notice\s+except\s+in\s+(?:an\s+)?emergenc)",
            re.IGNORECASE,
        ),
        explanation=(
            "Allows the landlord to enter the unit at any time or without advance notice, even "
            "outside emergencies."
        ),
        why_signer=(
            "Most tenants expect at least 24 hours' written notice before non-emergency visits "
            "for repairs or showings."
        ),
        why_drafter=(
            "Most housing laws require 24–48 hours' advance notice for non-emergency entry."
        ),
        question=(
            "Can we add at least 24 hours' advance written notice for any non-emergency entry "
            "during normal daytime hours?"
        ),
    ),
    _ClauseRule(
        rule_id="data_ai_training",
        category="privacy",
        severity="high",
        tone="red",
        title="Broad data sharing or AI model training license",
        margin_tag="Data / AI training",
        pattern=re.compile(
            r"\b(?:train(?:ing)?\s+(?:our\s+|its\s+)?(?:ai|artificial\s+intelligence|machine\s+learning|models?)"
            r"(?:\s+on|\s+using)?\s+(?:your\s+)?(?:content|data|inputs?|files?)|"
            r"(?:sell|share|disclose)\s+(?:your\s+)?(?:personal\s+)?(?:data|information)\s+with\s+"
            r"third[- ]party\s+(?:advertisers?|brokers?|marketing\s+partners?))\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:does\s+not|will\s+not|never)\s+(?:sell|train|use\s+your\s+(?:data|content)\s+to\s+train)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Allows the provider to train AI models on your files/inputs or share/sell personal "
            "data with third-party marketers."
        ),
        why_signer=(
            "Private work files, client spreadsheets, or personal notes could be absorbed into "
            "shared models or sold to ad brokers."
        ),
        why_drafter=(
            "Clarify whether customers can opt out of training and whether business tiers exclude "
            "training by default."
        ),
        question=(
            "Can we opt out of AI model training and third-party data sharing in writing before "
            "uploading confidential data?"
        ),
    ),
    _ClauseRule(
        rule_id="perpetual_content_license",
        category="ip",
        severity="high",
        tone="red",
        title="Perpetual, irrevocable license to your content",
        margin_tag="Perpetual license",
        pattern=re.compile(
            r"\b(?:perpetual,?\s+(?:and\s+)?irrevocable|irrevocable,?\s+(?:and\s+)?perpetual|"
            r"worldwide,?\s+royalty[- ]?free,?\s+(?:perpetual|irrevocable|sublicensable))\b"
            r"[^.]{0,140}\b(?:license|right\s+to\s+use|reproduce|distribute|modify)\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\b(?:solely\s+to\s+(?:provide|operate|deliver)\s+the\s+service)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Grants a permanent, unstoppable, royalty-free right to reuse, edit, or sublicense "
            "content you submit."
        ),
        why_signer=(
            "Even if you delete your account or end the contract, they keep the right to use "
            "anything you uploaded."
        ),
        why_drafter=(
            "Narrowing the license to 'solely as needed to operate the service' builds user trust."
        ),
        question=(
            "Can we narrow this license so it only lasts while I use the service and only for "
            "operating the service itself?"
        ),
    ),
    _ClauseRule(
        rule_id="perpetual_nda",
        category="privacy",
        severity="medium",
        tone="red",
        title="Confidentiality with no expiration date",
        margin_tag="Perpetual NDA",
        doc_types=("nda", "freelance", "employment", "general"),
        pattern=re.compile(
            r"\b(?:confidentiality\s+obligations?\s+(?:shall\s+)?(?:survive\s+)?(?:in\s+perpetuity|"
            r"indefinitely|forever)|perpetual\s+confidentiality|survive\s+termination\s+indefinitely)\b",
            re.IGNORECASE,
        ),
        exclude=re.compile(
            r"\bsolely\s+(?:with\s+respect\s+to|for)\s+trade\s+secrets\b", re.IGNORECASE
        ),
        explanation=(
            "Keeps ordinary confidential information locked under NDA forever, with no end date."
        ),
        why_signer=(
            "Tracking confidentiality forever for routine business details is hard; standard NDAs "
            "expire after 2–5 years (except for true trade secrets)."
        ),
        why_drafter=(
            "Limit perpetual survival to trade secrets and set a 2–5 year cap on general "
            "confidential info."
        ),
        question=(
            "Can we set a 3-year survival limit for general confidential information, keeping "
            "perpetual protection only for trade secrets?"
        ),
    ),
    _ClauseRule(
        rule_id="unlimited_revisions_scope",
        category="money",
        severity="medium",
        tone="red",
        title="Open-ended scope or unlimited revisions",
        margin_tag="Open-ended scope",
        doc_types=("freelance", "employment", "general"),
        pattern=re.compile(
            r"\b(?:unlimited\s+revisions?|until\s+(?:client|company)\s+is\s+(?:fully\s+)?satisfied|"
            r"sole\s+and\s+absolute\s+discretion\s+to\s+(?:accept|reject)\s+(?:deliverables|work)|"
            r"without\s+additional\s+(?:compensation|fee|charge))\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Ties acceptance or revisions to subjective satisfaction or requires extra work "
            "without extra pay."
        ),
        why_signer=(
            "Unlimited revisions or subjective rejection criteria can turn a fixed-price project "
            "into unpaid work."
        ),
        why_drafter=(
            "Define objective acceptance criteria and a set number of included revision rounds."
        ),
        question=(
            "Can we include 2 rounds of revisions against written specifications, with extra "
            "changes billed at an agreed hourly rate?"
        ),
    ),
    _ClauseRule(
        rule_id="one_sided_assignment",
        category="changes",
        severity="low",
        tone="red",
        title="One-sided assignment right",
        margin_tag="One-sided transfer",
        pattern=re.compile(
            r"\b(?:you|employee|tenant|contractor|customer)\s+may\s+not\s+assign\b[^.]{0,180}"
            r"\b(?:company|employer|landlord|client|vendor|provider)\s+may\s+(?:freely\s+)?assign\b",
            re.IGNORECASE,
        ),
        explanation=(
            "You cannot transfer this agreement to someone else, while the other party can hand "
            "your contract to a buyer or affiliate without asking."
        ),
        why_signer=(
            "If the company is acquired, you stay bound to the new owner even if their service "
            "or policies change."
        ),
        why_drafter=(
            "Standard M&A clause, though offering notice upon assignment avoids surprises."
        ),
        question=(
            "If the agreement is assigned to a third party, will I receive advance written notice?"
        ),
    ),
    _ClauseRule(
        rule_id="exclusive_venue",
        category="disputes",
        severity="low",
        tone="red",
        title="Exclusive out-of-area court venue",
        margin_tag="Fixed court venue",
        pattern=re.compile(
            r"\b(?:exclusive\s+(?:jurisdiction|venue)\s+of\s+the\s+"
            r"(?:state\s+and\s+federal\s+)?courts?\s+(?:located\s+in|of)\s+[A-Z][A-Za-z\s,]+|"
            r"irrevocably\s+submits?\s+to\s+the\s+exclusive\s+(?:jurisdiction|venue))\b",
            re.IGNORECASE,
        ),
        explanation=("Any lawsuit must be filed in the specific location named in this clause."),
        why_signer=(
            "If that court is in another state or country, defending or bringing a claim becomes "
            "expensive."
        ),
        why_drafter=("Confirm the chosen venue matches where your business operates."),
        question=(
            "If a dispute arises, can we allow remote appearances or venue where the services "
            "are performed?"
        ),
    ),
    # ---- Checked protections (blue) -----------------------------------------------------
    _ClauseRule(
        rule_id="ip_carveout",
        category="ip",
        severity="ok",
        tone="blue",
        title="Carveout for prior or personal projects",
        margin_tag="IP carveout",
        pattern=re.compile(
            r"\b(?:prior\s+inventions|excluded\s+inventions|"
            r"developed\s+entirely\s+on\s+(?:your|employee'?s?)\s+own\s+time\s+"
            r"without\s+(?:using\s+)?(?:company|employer)|open[- ]?source\s+contributions?)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Explicitly protects your existing projects or work created on your own time without "
            "company equipment."
        ),
        why_signer=(
            "Good protection—just make sure you actually list any existing projects on the "
            "attached exhibit before signing."
        ),
        why_drafter="Clear carveouts prevent future IP ownership disputes.",
        question=None,
    ),
    _ClauseRule(
        rule_id="liability_cap",
        category="liability",
        severity="ok",
        tone="blue",
        title="Liability cap stated",
        margin_tag="Liability capped",
        pattern=re.compile(
            r"\b(?:aggregate\s+liability|total\s+liability|maximum\s+liability)"
            r"[^.]{0,60}\b(?:shall\s+not\s+exceed|will\s+not\s+exceed|is\s+limited\s+to)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Sets an upper dollar ceiling on how much one party can owe the other in damages."
        ),
        why_signer=(
            "Check that the cap protects both sides (not only the vendor) and matches the value "
            "of the deal."
        ),
        why_drafter="Clearly limits financial exposure under the agreement.",
        question=None,
    ),
    _ClauseRule(
        rule_id="mutual_termination_notice",
        category="termination",
        severity="ok",
        tone="blue",
        title="Notice period or cure window before termination",
        margin_tag="Notice & cure",
        pattern=re.compile(
            r"\b(?:either\s+party\s+may\s+terminate[^.]{0,120}\b\d{1,3}\s*(?:calendar\s+|business\s+)?"
            r"days?(?:'s?|’s?)?\s+(?:prior\s+)?written\s+notice|"
            r"(?:opportunity|right)\s+to\s+cure\s+(?:such\s+)?(?:breach|default)\s+within\s+\d{1,3}\s+days?)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Gives advance written notice before ending the contract or a window to fix a problem "
            "before termination."
        ),
        why_signer=("Prevents sudden cutoffs and gives you time to fix an honest mistake."),
        why_drafter="Balanced exit process that reduces disputes.",
        question=None,
    ),
    _ClauseRule(
        rule_id="clear_payment_schedule",
        category="money",
        severity="ok",
        tone="blue",
        title="Clear payment timeline",
        margin_tag="Payment schedule",
        pattern=re.compile(
            r"\b(?:paid\s+within\s+\d{1,3}\s*(?:calendar\s+|business\s+)?days?\s+(?:of|after)\s+"
            r"(?:receipt\s+of\s+)?(?:an?\s+)?invoice|net[\s-]?\d{1,2}\s+days?|payable\s+on\s+the\s+\d{1,2}(?:st|nd|rd|th)?\s+day)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "States an explicit deadline for when invoices or recurring payments are due."
        ),
        why_signer=(
            "Clear payment dates make it much easier to plan cash flow and follow up if payment "
            "is late."
        ),
        why_drafter="Clear billing timing avoids payment ambiguity.",
        question=None,
    ),
    _ClauseRule(
        rule_id="confidentiality_carveouts",
        category="privacy",
        severity="ok",
        tone="blue",
        title="Standard NDA exceptions included",
        margin_tag="NDA carveouts",
        pattern=re.compile(
            r"\b(?:publicly\s+available|public\s+domain|independently\s+developed|"
            r"rightfully\s+(?:known|received)\s+(?:prior|from\s+a\s+third\s+party))\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Excludes public information, things you already knew, or work you develop "
            "independently from confidentiality restrictions."
        ),
        why_signer=(
            "Essential baseline protection so you aren't liable for information that becomes "
            "public through no fault of yours."
        ),
        why_drafter="Standard carveouts keep an NDA enforceable.",
        question=None,
    ),
    _ClauseRule(
        rule_id="deposit_return_window",
        category="rights",
        severity="ok",
        tone="blue",
        title="Security deposit return deadline",
        margin_tag="Deposit return",
        doc_types=("lease", "general"),
        pattern=re.compile(
            r"\b(?:security\s+deposit\s+(?:shall|will)\s+be\s+returned\s+within\s+\d{1,3}\s+days?|"
            r"itemized\s+(?:statement|list)\s+of\s+(?:any\s+)?deductions?)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Sets a deadline to return your security deposit and requires an itemized list for "
            "any deductions."
        ),
        why_signer=("Good tenant protection—take dated move-in and move-out photos to back it up."),
        why_drafter="Matches standard residential deposit-accounting requirements.",
        question=None,
    ),
    _ClauseRule(
        rule_id="data_export_deletion",
        category="privacy",
        severity="ok",
        tone="blue",
        title="Data export or deletion right",
        margin_tag="Data deletion",
        pattern=re.compile(
            r"\b(?:(?:export|retrieve|download)\s+(?:your|customer)\s+data\s+(?:upon|within|after)|"
            r"(?:delete|destroy|erase)\s+(?:all\s+)?(?:your|customer|personal)\s+data\s+within\s+\d{1,3}\s+days?)\b",
            re.IGNORECASE,
        ),
        explanation=(
            "Confirms you can export your data and have copies deleted when the agreement ends."
        ),
        why_signer=("Protects you from vendor lock-in and lingering copies of sensitive files."),
        why_drafter="Strong privacy commitment expected by modern customers.",
        question=None,
    ),
)


def extract_quote(text: str, start: int, end: int, max_len: int = 280) -> str:
    """Return a verbatim sentence-level substring of ``text`` containing ``[start, end)``."""
    # Walk backward to sentence boundary
    lo = 0
    for sep in (". ", "; ", "\n"):
        pos = text.rfind(sep, 0, start)
        if pos != -1:
            lo = max(lo, pos + len(sep))
    # Walk forward to sentence boundary
    hi = len(text)
    for sep in (". ", "; ", "\n"):
        pos = text.find(sep, end)
        if pos != -1:
            hi = min(hi, pos + (1 if sep != "\n" else 0))

    quote = text[lo:hi].strip()
    if len(quote) <= max_len:
        return quote

    # Center window on the match, always staying an exact slice of text
    half = (max_len - (end - start)) // 2
    win_lo = max(0, start - max(half, 30))
    win_hi = min(len(text), win_lo + max_len)
    if win_lo > 0:
        space = text.find(" ", win_lo, start)
        if space != -1 and space < start:
            win_lo = space + 1
    if win_hi < len(text):
        space = text.rfind(" ", end, win_hi)
        if space != -1 and space > end:
            win_hi = space
    return text[win_lo:win_hi].strip()


def _priority_categories(priorities: list[str]) -> set[Category]:
    mapping: dict[str, set[Category]] = {
        "money": {"money"},
        "renewal": {"renewal", "termination", "changes"},
        "ip": {"ip"},
        "non_compete": {"non_compete"},
        "liability": {"liability", "disputes"},
        "privacy": {"privacy", "rights"},
    }
    cats: set[Category] = set()
    for p in priorities:
        cats.update(mapping.get(p, set()))
    return cats


def analyze_clauses(
    clauses: list[Clause],
    *,
    doc_type: DocType,
    party_side: str,
    priorities: list[str],
    focus: str = "all",
) -> list[MarginNote]:
    """Run deterministic clause rules and return verified, quote-anchored ``MarginNote``s."""
    is_drafter = party_side in _DRAFTER_SIDES
    priority_cats = _priority_categories(priorities)
    hits_per_rule: dict[str, int] = {}
    notes: list[MarginNote] = []

    for clause in clauses:
        if clause.is_heading and len(clause.text) < 40:
            continue
        for rule in _RULES:
            if focus == "risks_only" and rule.tone != "red":
                continue
            if rule.doc_types is not None and doc_type not in rule.doc_types:
                continue
            if hits_per_rule.get(rule.rule_id, 0) >= _MAX_HITS_PER_RULE:
                continue
            match = rule.pattern.search(clause.text)
            if match is None:
                continue
            if rule.exclude is not None and rule.exclude.search(clause.text) is not None:
                continue

            quote = extract_quote(clause.text, match.start(), match.end())
            if quote not in clause.text:
                quote = clause.text[match.start() : match.end()]

            hits_per_rule[rule.rule_id] = hits_per_rule.get(rule.rule_id, 0) + 1
            priority_match = rule.category in priority_cats
            severity = rule.severity
            if priority_match and severity == "medium" and rule.tone == "red":
                severity = "high"

            notes.append(
                MarginNote(
                    id="",  # assigned after sorting
                    rule_id=rule.rule_id,
                    category=rule.category,
                    severity=severity,
                    tone=rule.tone,
                    title=rule.title,
                    margin_tag=rule.margin_tag,
                    clause_id=clause.id,
                    location=clause.location,
                    section=clause.section,
                    quote=quote,
                    explanation=rule.explanation,
                    why_it_matters=rule.why_drafter if is_drafter else rule.why_signer,
                    suggested_question=None if is_drafter else rule.question,
                    source="rule",
                    priority_match=priority_match,
                )
            )

    # Order: high -> medium -> low -> ok, then by document order
    clause_order = {c.id: c.index for c in clauses}
    notes.sort(
        key=lambda n: (
            -_SEVERITY_RANK[n.severity],
            not n.priority_match,
            clause_order.get(n.clause_id, 0),
        )
    )

    numbered: list[MarginNote] = []
    for idx, note in enumerate(notes, start=1):
        numbered.append(note.model_copy(update={"id": f"N{idx:02d}"}))
    return numbered


def find_missing_protections(
    doc_type: DocType,
    party_side: str,
    clauses: list[Clause],
    notes: list[MarginNote],
) -> list[MissingProtection]:
    """Identify common protective clauses absent from this document for the user's side."""
    full = "\n".join(c.text for c in clauses).lower()
    rule_ids = {n.rule_id for n in notes}
    missing: list[MissingProtection] = []

    def _add(category: Category, title: str, detail: str, question: str) -> None:
        missing.append(
            MissingProtection(
                id=f"M{len(missing) + 1:02d}",
                category=category,
                title=title,
                detail=detail,
                suggested_question=question,
            )
        )

    if doc_type == "lease" and party_side != "landlord":
        if "deposit_return_window" not in rule_ids and "security deposit" in full:
            _add(
                "rights",
                "No security deposit return deadline",
                "The lease mentions a security deposit but does not specify how many days the "
                "landlord has to return it or provide an itemized list of deductions.",
                "How many days after move-out will my security deposit and an itemized list of "
                "any deductions be returned?",
            )
        if not re.search(r"\b(?:24|48)\s+hours?\b|\badvance\s+(?:written\s+)?notice\b", full):
            _add(
                "rights",
                "No notice requirement for landlord entry",
                "The lease does not state how much advance notice the landlord must give before "
                "entering for non-emergency repairs or showings.",
                "Can we add a clause requiring at least 24 hours' written notice for non-emergency "
                "entry?",
            )
        if not re.search(r"\b(?:repair|maintenance|habitability)\b", full):
            _add(
                "rights",
                "Repair responsibilities not spelled out",
                "The text does not clearly separate major repairs (landlord) from routine upkeep "
                "(tenant).",
                "Who is responsible for major appliance, plumbing, and heating repairs, and what "
                "is the turnaround time?",
            )

    elif doc_type == "employment" and party_side != "employer":
        if "broad_ip_assignment" in rule_ids and "ip_carveout" not in rule_ids:
            _add(
                "ip",
                "No prior-inventions or personal-project carveout",
                "The agreement includes broad IP assignment without an exhibit or carveout "
                "protecting projects you already own or build on personal time.",
                "Can we attach a prior-inventions schedule and confirm off-hours personal projects "
                "unrelated to the company remain mine?",
            )
        if not re.search(r"\b(?:severance|notice\s+period|paid\s+time\s+off|vacation|pto)\b", full):
            _add(
                "rights",
                "Time off or exit terms not mentioned",
                "The document does not mention paid time off, notice periods, or severance.",
                "Where are paid time off, notice periods, and severance policies documented?",
            )

    elif doc_type == "freelance" and party_side != "client":
        if "clear_payment_schedule" not in rule_ids:
            _add(
                "money",
                "No payment due date (e.g., Net 15 / Net 30)",
                "The agreement does not clearly specify how many days the client has to pay an "
                "invoice after receiving it.",
                "Can we state payment terms explicitly (such as Net 15 or Net 30 from invoice "
                "receipt)?",
            )
        if not re.search(
            r"\b(?:kill\s+fee|cancellation\s+fee|work\s+completed\s+to\s+date)\b", full
        ):
            _add(
                "termination",
                "No cancellation / kill-fee protection",
                "If the client cancels mid-project, the agreement does not clearly guarantee "
                "payment for work completed plus reserved time.",
                "If the project is paused or cancelled early, will all completed milestones and "
                "hours worked to date be paid in full?",
            )
        if "liability_cap" not in rule_ids:
            _add(
                "liability",
                "No liability cap for the contractor",
                "Without a liability cap, a dispute could expose you to claims larger than the "
                "project fee.",
                "Can we cap total liability under this agreement at the total fees actually paid "
                "to me?",
            )

    elif doc_type == "nda" and party_side != "disclosing":
        if not re.search(
            r"\b(?:expire|term\s+of\s+\d|survive\s+for\s+\d|\d\s+(?:years?|months?)\s+after)\b",
            full,
        ):
            _add(
                "privacy",
                "No confidentiality expiration date",
                "The NDA does not state when confidentiality obligations end.",
                "Can we add a clear 2–3 year expiration for general confidential information?",
            )
        if "confidentiality_carveouts" not in rule_ids:
            _add(
                "privacy",
                "Standard NDA exclusions missing",
                "The text does not list standard exceptions for information that is already "
                "public, independently developed, or required to be disclosed by law.",
                "Can we add standard carveouts for publicly available, independently developed, "
                "and legally compelled disclosures?",
            )

    elif doc_type == "saas" and party_side != "vendor":
        if "data_export_deletion" not in rule_ids:
            _add(
                "privacy",
                "No data export or deletion guarantee",
                "The terms do not guarantee that you can export your data and have copies deleted "
                "within a set timeframe after cancelling.",
                "How do I export my data if I cancel, and how soon are backups permanently "
                "deleted?",
            )
        if not re.search(r"\b(?:uptime|service\s+level|sla|support)\b", full):
            _add(
                "rights",
                "No uptime or support commitment",
                "The document does not mention any service-level or uptime target.",
                "Is there a service-level agreement (SLA) or credit policy for extended downtime?",
            )

    else:
        if not re.search(r"\b(?:terminat|cancel)\b", full):
            _add(
                "termination",
                "No cancellation or exit clause found",
                "The text does not clearly explain how either side can end the agreement.",
                "How can either party end this agreement, and how much notice is required?",
            )
        if not re.search(r"\bgoverned\s+by\b|\bjurisdiction\b", full):
            _add(
                "disputes",
                "No governing law stated",
                "The document does not state which state or country's law applies if a dispute "
                "arises.",
                "Which jurisdiction's laws govern this agreement?",
            )

    return missing


def build_checklist(
    notes: list[MarginNote],
    missing: list[MissingProtection],
) -> list[NegotiationItem]:
    """Assemble a prioritized, deduplicated list of questions to ask before signing."""
    items: list[NegotiationItem] = []
    seen_topics: set[str] = set()

    for note in notes:
        if note.tone != "red" or not note.suggested_question:
            continue
        topic_key = note.rule_id
        if topic_key in seen_topics:
            continue
        seen_topics.add(topic_key)
        priority: str = "high" if note.severity == "high" else "medium"
        items.append(
            NegotiationItem(
                id=f"Q{len(items) + 1:02d}",
                priority="high" if priority == "high" else "medium",
                topic=note.title,
                question=note.suggested_question,
                clause_id=note.clause_id,
                location=note.location,
            )
        )

    for miss in missing:
        items.append(
            NegotiationItem(
                id=f"Q{len(items) + 1:02d}",
                priority="medium",
                topic=miss.title,
                question=miss.suggested_question,
                clause_id=None,
                location=None,
            )
        )

    return items


def build_template_headline(
    meta: DocumentMeta,
    notes: list[MarginNote],
    missing: list[MissingProtection],
) -> str:
    """Build a plain-English summary sentence directly from deterministic counts."""
    high = sum(1 for n in notes if n.severity == "high")
    medium = sum(1 for n in notes if n.severity == "medium")
    low = sum(1 for n in notes if n.severity == "low")
    checked = sum(1 for n in notes if n.severity == "ok")
    flagged = high + medium + low

    doc_label = {
        "employment": "employment agreement",
        "lease": "lease",
        "freelance": "freelance agreement",
        "nda": "NDA",
        "saas": "service terms document",
        "general": "document",
    }[meta.doc_type]

    if flagged == 0 and not missing:
        return (
            f"Reviewed {meta.filename} ({doc_label}, {meta.word_count:,} words) from the "
            f"{meta.party_side_label.lower()} perspective: no high-risk clauses stood out, "
            f"with {checked} standard protection(s) noted."
        )

    parts: list[str] = []
    if high:
        parts.append(f"{high} high-risk")
    if medium:
        parts.append(f"{medium} medium-risk")
    if low:
        parts.append(f"{low} minor")
    risk_phrase = (
        ", ".join(parts) + " clause" + ("s" if flagged != 1 else "")
        if parts
        else "no flagged clauses"
    )
    missing_phrase = (
        f" and {len(missing)} missing protection" + ("s" if len(missing) != 1 else "")
        if missing
        else ""
    )
    checked_phrase = (
        f"; {checked} checked protection" + ("s" if checked != 1 else "") + " found"
        if checked
        else ""
    )
    return (
        f"Reviewed {meta.filename} ({doc_label}, {meta.word_count:,} words) for the "
        f"{meta.party_side_label.lower()}: flagged {risk_phrase}{missing_phrase}{checked_phrase}."
    )
