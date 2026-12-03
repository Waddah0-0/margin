"""Comprehensive tests for the Fine Print document reviewer agent."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fine_print import ACCEPTED, FinePrintAgent, __version__
from fine_print.extract import detect_doc_type, extract_key_terms, redact_pii
from fine_print.ingest import IngestError, ingest_document
from fine_print.models import Clause
from fine_print.rules import analyze_clauses, find_missing_protections
from margin_core import (
    CancellationToken,
    ProgressEvent,
    QuestionBatch,
    RunContext,
)
from margin_core.llm import MockLLM
from margin_core.reporting import to_json, to_markdown

_SAMPLE_CONTRACT = (
    Path(__file__).resolve().parents[3] / "examples" / "sample_freelance_contract.txt"
)


def _write_minimal_pdf(path: Path, pages: list[str]) -> None:
    """Create a valid multi-page text PDF using pypdf without external font assets."""
    from pypdf import PdfWriter
    from pypdf.generic import (
        DecodedStreamObject,
        DictionaryObject,
        NameObject,
        NumberObject,
    )

    writer = PdfWriter()
    for text in pages:
        page = writer.add_blank_page(width=612, height=792)
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        font_ref = writer._add_object(font)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )
        safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        lines = safe.splitlines() or [safe]
        commands = ["BT", "/F1 11 Tf", "50 740 Td"]
        for i, line in enumerate(lines):
            if i > 0:
                commands.append("0 -16 Td")
            commands.append(f"({line}) Tj")
        commands.append("ET")
        stream = DecodedStreamObject()
        stream.set_data("\n".join(commands).encode("latin-1"))
        stream_ref = writer._add_object(stream)
        page[NameObject("/Contents")] = stream_ref
        page[NameObject("/Rotate")] = NumberObject(0)

    with path.open("wb") as handle:
        writer.write(handle)


def _write_minimal_docx(path: Path, paragraphs: list[tuple[str, bool]]) -> None:
    """Create a valid .docx archive with paragraphs and optional Heading1 styles."""
    body_xml: list[str] = []
    for text, is_heading in paragraphs:
        esc = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        style = '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' if is_heading else ""
        body_xml.append(f"<w:p>{style}<w:r><w:t>{esc}</w:t></w:r></w:p>")
    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(body_xml)}</w:body>"
        "</w:document>"
    )
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("word/document.xml", doc_xml.encode("utf-8"))


def test_agent_metadata_and_lightweight_import() -> None:
    info = FinePrintAgent.info()
    assert info.id == "fine-print"
    assert info.version == __version__ == "0.1.0"
    assert info.primary_input == "document"
    assert info.uses_llm is True
    assert info.requires_git is False
    assert ".pdf" in ACCEPTED and ".docx" in ACCEPTED

    agent_src = str(Path(__file__).resolve().parents[1] / "src")
    core_src = str(Path(__file__).resolve().parents[3] / "packages" / "core" / "src")
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(
            [p for p in (agent_src, core_src, os.environ.get("PYTHONPATH", "")) if p]
        ),
    }
    proc = subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys, fine_print; "
            "assert 'pypdf' not in sys.modules; "
            "assert 'fine_print.ingest' not in sys.modules; "
            "assert fine_print.__version__ == '0.1.0'",
        ],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_ingest_supports_pdf_docx_html_md_and_errors(tmp_path: Path) -> None:
    # 1. PDF
    pdf = tmp_path / "lease.pdf"
    _write_minimal_pdf(
        pdf,
        [
            "1. Rent and Deposit",
            "Tenant agrees to pay monthly rent of $2,400 due on the 1st of each month.",
        ],
    )
    pdf_doc = ingest_document(str(pdf))
    assert pdf_doc.file_format == "PDF"
    assert pdf_doc.pages == 2
    assert any("$2,400" in c.text for c in pdf_doc.clauses)
    assert pdf_doc.clauses[0].location.startswith("p. 1,")

    # 2. DOCX
    docx = tmp_path / "offer.docx"
    _write_minimal_docx(
        docx,
        [
            ("Compensation & Equity", True),
            ("Employer will pay Employee a base salary of $145,000 per year.", False),
        ],
    )
    docx_doc = ingest_document(str(docx))
    assert docx_doc.file_format == "DOCX"
    assert docx_doc.clauses[0].is_heading is True
    assert docx_doc.clauses[1].section == "Compensation & Equity"
    assert "$145,000" in docx_doc.clauses[1].text

    # 3. HTML (strips scripts/styles)
    html_file = tmp_path / "terms.html"
    html_file.write_text(
        "<html><head><style>.x{color:red}</style><script>alert(1)</script></head>"
        "<body><h1>Terms of Service</h1>"
        "<p>We may modify these terms at any time.</p></body></html>",
        encoding="utf-8",
    )
    html_doc = ingest_document(str(html_file))
    assert html_doc.file_format == "HTML"
    joined = " ".join(c.text for c in html_doc.clauses)
    assert "alert(1)" not in joined
    assert "modify these terms" in joined

    # 4. Markdown
    md = tmp_path / "nda.md"
    md.write_text(
        "# Non-Disclosure Agreement\n\nConfidential information stays private.\n", encoding="utf-8"
    )
    md_doc = ingest_document(str(md))
    assert md_doc.file_format == "Markdown"
    assert md_doc.clauses[0].is_heading is True

    # 5. Errors
    with pytest.raises(IngestError, match="File not found"):
        ingest_document(str(tmp_path / "nope.pdf"))

    empty = tmp_path / "empty.txt"
    empty.write_text("", encoding="utf-8")
    with pytest.raises(IngestError, match="empty"):
        ingest_document(str(empty))

    bad_ext = tmp_path / "archive.zip"
    bad_ext.write_bytes(b"PK\x03\x04")
    with pytest.raises(IngestError, match="Unsupported file type"):
        ingest_document(str(bad_ext))


def test_extraction_detection_and_pii_redaction() -> None:
    clauses = [
        Clause(
            id="C001",
            index=1,
            section="Lease Agreement",
            page=1,
            paragraph=1,
            location="p. 1, ¶1",
            text=(
                "This lease between Oakwood Properties and Sam Lee starts on March 1, 2027 "
                "for an initial term of 12 months. Monthly rent is $2,200/month with a "
                "security deposit of $2,200. Late fee of 5% applies after 5 days."
            ),
        ),
        Clause(
            id="C002",
            index=2,
            section="Renewal",
            page=1,
            paragraph=2,
            location="p. 1, ¶2",
            text=(
                "Either party must give 60 days' written notice before expiration. "
                "Governed by the laws of the State of California."
            ),
        ),
    ]
    doc_type, indicators = detect_doc_type(clauses)
    assert doc_type == "lease"
    assert indicators

    terms = extract_key_terms(clauses)
    kinds = {t.kind for t in terms}
    assert {"money", "date", "duration", "notice", "percentage", "jurisdiction"} <= kinds

    raw = (
        "Contact jane.doe@example.com or (415) 555-0199, SSN 123-45-6789, "
        "account 987654321012. Monthly rent is $2,200 due January 15, 2027 (30 days' notice)."
    )
    redacted = redact_pii(raw)
    assert "jane.doe@example.com" not in redacted
    assert "555-0199" not in redacted
    assert "123-45-6789" not in redacted
    assert "987654321012" not in redacted
    assert "$2,200" in redacted
    assert "January 15, 2027" in redacted
    assert "30 days' notice" in redacted


def test_rules_exclusions_verbatim_quotes_and_missing_protections() -> None:
    clauses = [
        Clause(
            id="C001",
            index=1,
            section="Renewal",
            paragraph=1,
            location="¶1",
            text="This agreement does not automatically renew at the end of the term.",
        ),
        Clause(
            id="C002",
            index=2,
            section="Data",
            paragraph=2,
            location="¶2",
            text="Provider will not train AI models on your content or sell your personal data.",
        ),
        Clause(
            id="C003",
            index=3,
            section="IP",
            paragraph=3,
            location="¶3",
            text=(
                "Employee hereby assigns all inventions whether or not conceived during working "
                "hours to Employer as sole and exclusive property."
            ),
        ),
        Clause(
            id="C004",
            index=4,
            section="Liability",
            paragraph=4,
            location="¶4",
            text=(
                "Aggregate liability under this Agreement shall not exceed the fees paid "
                "in 12 months."
            ),
        ),
    ]
    notes = analyze_clauses(
        clauses,
        doc_type="employment",
        party_side="employee",
        priorities=["ip"],
        focus="all",
    )
    rule_ids = {n.rule_id for n in notes}
    assert "auto_renewal" not in rule_ids
    assert "data_ai_training" not in rule_ids
    assert "broad_ip_assignment" in rule_ids
    assert "liability_cap" in rule_ids

    by_id = {c.id: c for c in clauses}
    for note in notes:
        assert note.quote in by_id[note.clause_id].text

    risks_only = analyze_clauses(
        clauses,
        doc_type="employment",
        party_side="employee",
        priorities=["ip"],
        focus="risks_only",
    )
    assert all(n.tone == "red" for n in risks_only)

    missing = find_missing_protections("employment", "employee", clauses, notes)
    assert any("prior-inventions" in m.title.lower() for m in missing)


async def test_end_to_end_template_exports_and_hitl(tmp_path: Path) -> None:
    contract = tmp_path / "freelance_sow.txt"
    contract.write_text(
        "INDEPENDENT CONTRACTOR AGREEMENT\n\n"
        "1. Scope\n"
        "Contractor agrees to provide unlimited revisions until Client is fully satisfied.\n\n"
        "2. Term & Renewal\n"
        "This agreement will automatically renew for successive one-year terms unless either "
        "party gives 60 days' written notice. Total fee is $12,000.\n\n"
        "3. Intellectual Property\n"
        "All deliverables are work made for hire and Contractor assigns all right, title, and "
        "interest in the deliverables immediately.\n\n"
        "4. Confidentiality\n"
        "Obligations do not apply to information that is publicly available "
        "or independently developed.\n",
        encoding="utf-8",
    )

    asked_batches: list[QuestionBatch] = []

    async def responder(batch: QuestionBatch) -> dict[str, Any]:
        asked_batches.append(batch)
        return {
            "doc_type": "freelance",
            "side": "contractor",
            "priorities": ["money", "ip", "renewal"],
        }

    events: list[ProgressEvent] = []
    out_dir = tmp_path / "exports"
    result = await FinePrintAgent().execute(
        {
            "document": str(contract),
            "use_llm": False,
            "output_dir": str(out_dir),
        },
        ctx=RunContext(progress=events.append, responder=responder),
    )

    assert result.status == "ok", result.error
    assert len(asked_batches) == 1
    assert [a.source for a in result.metadata.answers] == ["user", "user", "user"]
    assert result.data["writer_mode"] == "template"
    assert result.data["document"]["doc_type"] == "freelance"
    assert result.data["document"]["party_side"] == "contractor"
    assert result.data["risk_counts"]["high"] >= 2
    assert result.data["risk_counts"]["checked"] >= 1
    assert len(result.data["missing_protections"]) >= 1
    assert len(result.data["checklist"]) >= 2

    written_names = [Path(p).name for p in result.data["files"]]
    assert written_names == [
        "freelance_sow.review.html",
        "freelance_sow.checklist.md",
        "freelance_sow.terms.csv",
    ]
    html_text = (out_dir / "freelance_sow.review.html").read_text(encoding="utf-8")
    md_text = (out_dir / "freelance_sow.checklist.md").read_text(encoding="utf-8")
    csv_text = (out_dir / "freelance_sow.terms.csv").read_text(encoding="utf-8-sig")
    assert "<!doctype html>" in html_text
    assert "Questions before signing" in md_text
    assert "$12,000" in csv_text
    assert to_markdown(result)
    assert json.loads(to_json(result))["agent_id"] == "fine-print"
    assert "done" in [e.stage for e in events]


async def test_llm_enrichment_redacts_pii_and_rejects_hallucinated_numbers(tmp_path: Path) -> None:
    doc = tmp_path / "lease.txt"
    doc.write_text(
        "RESIDENTIAL LEASE AGREEMENT\n\n"
        "Tenant (jane.private@example.com, 555-234-5678, SSN 123-45-6789) rents the unit "
        "from Landlord for $2,000 per month. This lease will automatically renew for successive "
        "one-year terms unless Tenant gives 60 days' written notice.\n",
        encoding="utf-8",
    )

    # 1. Valid LLM draft is accepted and PII never appears in the prompt
    valid_payload = json.dumps(
        {
            "summary_headline": (
                "Reviewed lease.txt for the tenant: watch the automatic renewal notice deadline."
            ),
            "notes": [
                {
                    "note_id": "N01",
                    "plain_english": (
                        "The lease renews for another year automatically unless you send "
                        "written notice 60 days before it ends."
                    ),
                    "why_it_matters": (
                        "Missing that deadline locks you into another full year at $2,000."
                    ),
                    "suggested_question": (
                        "Can we switch renewal to month-to-month instead of automatic renewal?"
                    ),
                }
            ],
        }
    )
    llm_ok = MockLLM(responses=[valid_payload])
    res_ok = await FinePrintAgent(llm=llm_ok).execute(
        {"document": str(doc), "assume_defaults": True, "use_llm": True}
    )
    assert res_ok.status == "ok", res_ok.error
    assert res_ok.data["writer_mode"] == "model"
    assert res_ok.data["notes"][0]["source"] == "model"
    assert "month-to-month" in res_ok.data["notes"][0]["suggested_question"]
    sent_prompt = "\n".join(m.content for m in llm_ok.calls[0].messages)
    assert "jane.private@example.com" not in sent_prompt
    assert "123-45-6789" not in sent_prompt
    assert "555-234-5678" not in sent_prompt

    # 2. Draft inventing a fake dollar amount ($99,999) is rejected and falls back to templates
    bad_payload = json.dumps(
        {
            "summary_headline": "This lease carries a huge $99,999 penalty.",
            "notes": [
                {
                    "note_id": "N01",
                    "plain_english": "You owe a $99,999 fee if you miss the 999 days deadline.",
                    "why_it_matters": "This is illegal and you must not sign.",
                    "suggested_question": "Remove this.",
                }
            ],
        }
    )
    llm_bad = MockLLM(responses=[bad_payload, bad_payload])
    res_bad = await FinePrintAgent(llm=llm_bad).execute(
        {"document": str(doc), "assume_defaults": True, "use_llm": True}
    )
    assert res_bad.status == "ok", res_bad.error
    assert res_bad.data["writer_mode"] == "template"
    assert res_bad.data["notes"][0]["source"] == "rule"
    assert any("citation checks" in w.lower() for w in res_bad.warnings)


async def test_cancellation_and_sample_contract() -> None:
    res = await FinePrintAgent().execute(
        {"document": str(_SAMPLE_CONTRACT), "assume_defaults": True, "use_llm": False}
    )
    assert res.status == "ok", res.error
    assert res.data["document"]["detected_type"] == "freelance"
    assert res.data["risk_counts"]["high"] >= 5
    assert res.data["risk_counts"]["checked"] >= 1

    token = CancellationToken()
    token.cancel()
    cancelled = await FinePrintAgent().execute(
        {"document": str(_SAMPLE_CONTRACT), "assume_defaults": True, "use_llm": False},
        ctx=RunContext(cancel_token=token),
    )
    assert cancelled.status == "error"
    assert "cancelled" in (cancelled.error or "").lower()
