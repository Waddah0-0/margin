"""Fine Print: reads contracts, leases, offers, and policies with notes in the margin."""

from __future__ import annotations

from margin_core import AgentResult, BaseAgent, Evidence, Finding, RunContext

from fine_print.models import FinePrintInput, FinePrintOutput

_SEVERITY_SCORE: dict[str, float] = {
    "high": 1.0,
    "medium": 0.6,
    "low": 0.3,
    "ok": 0.0,
}


class FinePrintAgent(BaseAgent):
    id = "fine-print"
    name = "Fine Print"
    description = (
        "Reads a contract, lease, offer, or policy and puts plain-English notes in the margin."
    )
    version = "0.1.0"
    InputModel = FinePrintInput
    OutputModel = FinePrintOutput
    primary_input = "document"
    uses_llm = True
    requires_git = False

    async def run(self, input: FinePrintInput, ctx: RunContext) -> AgentResult:
        import asyncio
        import math

        from fine_print.exports import write_reports
        from fine_print.extract import detect_doc_type, extract_key_terms, extract_parties
        from fine_print.ingest import ingest_document
        from fine_print.models import DocumentMeta
        from fine_print.questions import confirm_review_context
        from fine_print.rules import (
            CAVEAT_TEXT,
            analyze_clauses,
            build_checklist,
            build_template_headline,
            find_missing_protections,
        )
        from fine_print.write import enrich_with_model

        ctx.report_progress("ingest", "Reading document", 0.1)
        doc = await asyncio.to_thread(ingest_document, input.document)

        for warning in doc.warnings:
            ctx.warn(warning)
        ctx.check_cancelled()

        ctx.report_progress("extract", "Extracting dates, amounts, and clauses", 0.25)
        detected_type, indicators = detect_doc_type(doc.clauses)
        parties = extract_parties(doc.clauses)
        key_terms = extract_key_terms(doc.clauses)

        review_ctx = await confirm_review_context(
            detected_type,
            indicators,
            ctx,
            preset=input.answers,
            assume_defaults=input.assume_defaults,
        )
        ctx.check_cancelled()

        meta = DocumentMeta(
            filename=doc.filename,
            file_format=doc.file_format,
            pages=doc.pages,
            word_count=doc.word_count,
            paragraph_count=len(doc.clauses),
            char_count=doc.char_count,
            reading_minutes=max(1, math.ceil(doc.word_count / 220)),
            detected_type=detected_type,
            doc_type=review_ctx.doc_type,
            party_side=review_ctx.party_side,
            party_side_label=review_ctx.party_side_label,
            priorities=review_ctx.priorities,
            parties=parties,
        )

        ctx.report_progress("analyze", "Checking clauses and missing protections", 0.5)
        notes = analyze_clauses(
            doc.clauses,
            doc_type=review_ctx.doc_type,
            party_side=review_ctx.party_side,
            priorities=review_ctx.priorities,
            focus=input.focus,
        )
        missing = find_missing_protections(
            review_ctx.doc_type,
            review_ctx.party_side,
            doc.clauses,
            notes,
        )
        template_headline = build_template_headline(meta, notes, missing)
        ctx.check_cancelled()

        if input.use_llm and ctx.llm is not None and notes and input.max_clauses_for_llm > 0:
            ctx.report_progress("write", "Writing plain-English notes with model", 0.7)
        headline, notes, used_model = await enrich_with_model(
            meta,
            doc.clauses,
            notes,
            template_headline,
            ctx,
            use_llm=input.use_llm,
            redact=input.redact_personal_info,
            max_clauses=input.max_clauses_for_llm,
        )
        ctx.check_cancelled()

        checklist = build_checklist(notes, missing)
        risk_counts = {
            "high": sum(1 for n in notes if n.severity == "high"),
            "medium": sum(1 for n in notes if n.severity == "medium"),
            "low": sum(1 for n in notes if n.severity == "low"),
            "checked": sum(1 for n in notes if n.severity == "ok"),
        }

        output = FinePrintOutput(
            document=meta,
            caveat=CAVEAT_TEXT,
            summary_headline=headline,
            risk_counts=risk_counts,
            clauses=doc.clauses,
            notes=notes,
            key_terms=key_terms,
            missing_protections=missing,
            checklist=checklist,
            writer_mode="model" if used_model else "template",
        )

        if input.output_dir:
            ctx.report_progress("export", f"Writing review files to {input.output_dir}", 0.92)
            output.files = await asyncio.to_thread(write_reports, input.output_dir, output)

        findings = _build_findings(output)
        ctx.report_progress("done", "Finished", 1.0)
        return self.make_result(
            summary=headline,
            output=output,
            findings=findings,
            status="partial" if doc.warnings else "ok",
        )


def _build_findings(output: FinePrintOutput) -> list[Finding]:
    findings: list[Finding] = []
    for note in output.notes:
        ev = [
            Evidence(
                kind="quote",
                location=f"{note.clause_id} ({note.location})",
                detail=f'"{note.quote}"',
            )
        ]
        if note.suggested_question:
            ev.append(
                Evidence(
                    kind="question",
                    location=note.location,
                    detail=f"Ask before signing: {note.suggested_question}",
                )
            )
        findings.append(
            Finding(
                title=f"{note.title} ({note.margin_tag})",
                severity_or_score=_SEVERITY_SCORE.get(note.severity, 0.3),
                summary=f"{note.explanation} {note.why_it_matters}",
                evidence=ev,
            )
        )
    for miss in output.missing_protections:
        findings.append(
            Finding(
                title=f"Not mentioned: {miss.title}",
                severity_or_score=0.5,
                summary=miss.detail,
                evidence=[
                    Evidence(
                        kind="question",
                        location="document",
                        detail=f"Ask before signing: {miss.suggested_question}",
                    )
                ],
            )
        )
    return findings
