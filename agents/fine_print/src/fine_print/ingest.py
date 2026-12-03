"""Local document ingestion for PDF, DOCX, plain text, Markdown, and HTML files."""

from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree as ET

from fine_print.models import ACCEPTED, Clause

MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_DOCX_XML_BYTES = 20 * 1024 * 1024
MAX_PAGES = 200
MAX_CLAUSES = 1500
MAX_CLAUSE_CHARS = 4000

_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]+")
_MULTI_SPACE_RE = re.compile(r"[ \t]+")
_MD_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*$")
_SECTION_HEADING_RE = re.compile(
    r"^(?:(?:ARTICLE|SECTION|CLAUSE|PART|SCHEDULE|EXHIBIT)\s+[A-Z0-9IVX]+(?:[.:)\-]\s*.*)?|"
    r"(?:\d+(?:\.\d+){0,2})[.)]\s+[A-Z][^\n]{1,90})$"
)
_ALL_CAPS_HEADING_RE = re.compile(r"^[A-Z0-9][A-Z0-9\s,&/\-–—:]{2,70}$")


class IngestError(ValueError):
    """Raised when a document cannot be read or contains no usable text."""


@dataclass
class _RawBlock:
    text: str
    page: int | None = None
    is_heading: bool = False


@dataclass
class IngestedDocument:
    filename: str
    file_format: str
    pages: int | None
    clauses: list[Clause]
    word_count: int
    char_count: int
    warnings: list[str] = field(default_factory=list)


def _clean_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    text = _CONTROL_RE.sub("", text)
    lines = [_MULTI_SPACE_RE.sub(" ", line).strip() for line in text.split("\n")]
    return "\n".join(line for line in lines if line).strip()


def _looks_like_heading(text: str) -> bool:
    if "\n" in text or len(text) > 100 or len(text) < 2:
        return False
    stripped = text.strip()
    if stripped.endswith((".", ";", ",")):
        # Allow numbered titles like "1. Term and Renewal." when short and title-cased
        if not re.match(r"^\d+(?:\.\d+)?[.)]\s+[A-Z][^.]+\.$", stripped) or len(stripped) > 65:
            return False
    if _SECTION_HEADING_RE.match(stripped):
        return True
    if _ALL_CAPS_HEADING_RE.match(stripped) and any(ch.isalpha() for ch in stripped):
        words = stripped.split()
        if 1 <= len(words) <= 10:
            return True
    return False


def _split_long_text(text: str) -> list[str]:
    """Break very long single blocks on sentence boundaries so margin notes stay focused."""
    if len(text) <= MAX_CLAUSE_CHARS:
        return [text]
    parts: list[str] = []
    remaining = text
    while len(remaining) > MAX_CLAUSE_CHARS:
        cut = remaining.rfind(". ", 0, MAX_CLAUSE_CHARS)
        if cut < MAX_CLAUSE_CHARS // 3:
            cut = remaining.rfind(" ", 0, MAX_CLAUSE_CHARS)
        if cut <= 0:
            cut = MAX_CLAUSE_CHARS
        else:
            cut += 1
        parts.append(remaining[:cut].strip())
        remaining = remaining[cut:].strip()
    if remaining:
        parts.append(remaining)
    return parts


def _blocks_from_plain_text(
    raw: str, *, page: int | None = None, is_md: bool = False
) -> list[_RawBlock]:
    normalized = raw.replace("\r\n", "\n").replace("\r", "\n")
    chunks = re.split(r"\n\s*\n+", normalized)
    blocks: list[_RawBlock] = []
    for chunk in chunks:
        lines = [line.strip() for line in chunk.split("\n") if line.strip()]
        if not lines:
            continue
        # Separate leading heading line if followed by body text in the same block
        if len(lines) > 1:
            first = lines[0]
            md_match = _MD_HEADING_RE.match(first) if is_md else None
            if md_match:
                blocks.append(_RawBlock(_clean_text(md_match.group(2)), page=page, is_heading=True))
                lines = lines[1:]
            elif _looks_like_heading(first):
                blocks.append(_RawBlock(_clean_text(first), page=page, is_heading=True))
                lines = lines[1:]
        joined = _clean_text(" ".join(lines))
        if not joined:
            continue
        if is_md:
            md_match = _MD_HEADING_RE.match(joined)
            if md_match:
                blocks.append(_RawBlock(_clean_text(md_match.group(2)), page=page, is_heading=True))
                continue
        is_heading = _looks_like_heading(joined)
        for piece in _split_long_text(joined):
            blocks.append(_RawBlock(piece, page=page, is_heading=is_heading))
    return blocks


def _read_text_file(path: Path) -> str:
    raw = path.read_bytes()
    if b"\x00" in raw[:4096]:
        raise IngestError(f"{path.name} looks like a binary file, not plain text.")
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _ingest_pdf(path: Path) -> tuple[list[_RawBlock], int, list[str]]:
    from pypdf import PdfReader

    warnings: list[str] = []
    try:
        reader = PdfReader(str(path))
    except Exception as exc:
        raise IngestError(f"Could not open PDF {path.name}: {exc}") from exc

    if reader.is_encrypted:
        try:
            decrypted = reader.decrypt("")
        except Exception as exc:
            raise IngestError(
                f"{path.name} is password-protected. Unlock it first and run again."
            ) from exc
        if not decrypted:
            raise IngestError(f"{path.name} is password-protected. Unlock it first and run again.")

    total_pages = len(reader.pages)
    if total_pages == 0:
        raise IngestError(f"{path.name} has no pages.")

    pages_to_read = min(total_pages, MAX_PAGES)
    if total_pages > MAX_PAGES:
        warnings.append(
            f"Read the first {MAX_PAGES} of {total_pages} pages; later pages were skipped."
        )

    blocks: list[_RawBlock] = []
    empty_pages = 0
    for idx in range(pages_to_read):
        try:
            text = reader.pages[idx].extract_text() or ""
        except Exception as exc:
            warnings.append(f"Could not extract text from page {idx + 1}: {exc}")
            continue
        if not text.strip():
            empty_pages += 1
            continue
        blocks.extend(_blocks_from_plain_text(text, page=idx + 1, is_md=False))

    if empty_pages and empty_pages < pages_to_read:
        warnings.append(
            f"{empty_pages} of {pages_to_read} pages had no selectable text "
            "(likely scanned images)."
        )
    if not blocks:
        raise IngestError(
            f"No selectable text was found in {path.name}. "
            "If this PDF is a scanned image, run OCR on it first."
        )
    return blocks, total_pages, warnings


def _ingest_docx(path: Path) -> tuple[list[_RawBlock], int | None, list[str]]:
    warnings: list[str] = []
    try:
        with zipfile.ZipFile(path) as archive:
            if "word/document.xml" not in archive.namelist():
                raise IngestError(f"{path.name} is not a valid Word (.docx) file.")
            info = archive.getinfo("word/document.xml")
            if info.file_size > MAX_DOCX_XML_BYTES:
                limit_mb = MAX_DOCX_XML_BYTES // (1024 * 1024)
                raise IngestError(
                    f"{path.name} document XML exceeds the {limit_mb} MB safety limit."
                )
            xml_bytes = archive.read("word/document.xml")
    except zipfile.BadZipFile as exc:
        raise IngestError(f"{path.name} is not a valid Word (.docx) archive.") from exc

    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise IngestError(f"Could not parse Word XML in {path.name}: {exc}") from exc

    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    body = root.find("w:body", ns)
    if body is None:
        raise IngestError(f"No document body found in {path.name}.")

    blocks: list[_RawBlock] = []

    def _paragraph_text(p_elem: ET.Element) -> str:
        parts: list[str] = []
        for elem in p_elem.iter():
            tag = elem.tag.rsplit("}", 1)[-1]
            if tag == "t" and elem.text:
                parts.append(elem.text)
            elif tag == "tab":
                parts.append("\t")
            elif tag in ("br", "cr"):
                parts.append("\n")
        return _clean_text("".join(parts))

    def _paragraph_is_heading(p_elem: ET.Element, text: str) -> bool:
        style = p_elem.find("./w:pPr/w:pStyle", ns)
        if style is not None:
            val = style.attrib.get(f"{{{ns['w']}}}val", "")
            if val.lower().startswith(("heading", "title", "subtitle")):
                return True
        return _looks_like_heading(text)

    for child in body:
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            text = _paragraph_text(child)
            if not text:
                continue
            heading = _paragraph_is_heading(child, text)
            for piece in _split_long_text(text):
                blocks.append(_RawBlock(piece, page=None, is_heading=heading))
        elif tag == "tbl":
            for row in child.findall(".//w:tr", ns):
                cells: list[str] = []
                for cell in row.findall("./w:tc", ns):
                    cell_text = " ".join(
                        t for p in cell.findall(".//w:p", ns) if (t := _paragraph_text(p))
                    )
                    if cell_text:
                        cells.append(cell_text)
                if cells:
                    row_text = _clean_text(" | ".join(cells))
                    for piece in _split_long_text(row_text):
                        blocks.append(_RawBlock(piece, page=None, is_heading=False))

    if not blocks:
        raise IngestError(f"No readable text was found in {path.name}.")
    return blocks, None, warnings


class _HTMLBlockExtractor(HTMLParser):
    _SKIP_TAGS = frozenset({"script", "style", "noscript", "svg", "template"})
    _BLOCK_TAGS = frozenset(
        {
            "p",
            "div",
            "li",
            "tr",
            "section",
            "article",
            "blockquote",
            "pre",
            "dt",
            "dd",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
        }
    )
    _HEADING_TAGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._buf: list[str] = []
        self._in_heading = False
        self.blocks: list[_RawBlock] = []

    def _flush(self) -> None:
        text = _clean_text("".join(self._buf))
        self._buf.clear()
        if text:
            heading = self._in_heading or _looks_like_heading(text)
            for piece in _split_long_text(text):
                self.blocks.append(_RawBlock(piece, page=None, is_heading=heading))

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        low = tag.lower()
        if low in self._SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        if low in self._BLOCK_TAGS:
            self._flush()
            if low in self._HEADING_TAGS:
                self._in_heading = True
        elif low == "br":
            self._buf.append("\n")

    def handle_endtag(self, tag: str) -> None:
        low = tag.lower()
        if low in self._SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
            return
        if self._skip_depth:
            return
        if low in self._BLOCK_TAGS:
            self._flush()
            if low in self._HEADING_TAGS:
                self._in_heading = False

    def handle_data(self, data: str) -> None:
        if not self._skip_depth:
            self._buf.append(data)

    def finish(self) -> list[_RawBlock]:
        self._flush()
        return self.blocks


def _ingest_html(path: Path) -> tuple[list[_RawBlock], int | None, list[str]]:
    raw = _read_text_file(path)
    parser = _HTMLBlockExtractor()
    parser.feed(raw)
    parser.close()
    blocks = parser.finish()
    if not blocks:
        raise IngestError(f"No readable text was found in {path.name}.")
    return blocks, None, []


def ingest_document(document_path: str) -> IngestedDocument:
    """Load a local document and split it into numbered, section-aware ``Clause`` objects."""
    path = Path(document_path).expanduser().resolve()
    if not path.exists():
        raise IngestError(f"File not found: {document_path}")
    if not path.is_file():
        raise IngestError(f"Path is not a file: {document_path}")

    size = path.stat().st_size
    if size == 0:
        raise IngestError(f"{path.name} is empty.")
    if size > MAX_FILE_BYTES:
        limit_mb = MAX_FILE_BYTES // (1024 * 1024)
        raise IngestError(f"{path.name} exceeds the {limit_mb} MB file size limit.")

    ext = path.suffix.lower()
    pages: int | None
    if ext == ".pdf":
        raw_blocks, pages, warnings = _ingest_pdf(path)
        file_format = "PDF"
    elif ext == ".docx":
        raw_blocks, pages, warnings = _ingest_docx(path)
        file_format = "DOCX"
    elif ext in (".html", ".htm"):
        raw_blocks, pages, warnings = _ingest_html(path)
        file_format = "HTML"
    elif ext in (".txt", ".md", ".markdown", ".text", ""):
        raw_text = _read_text_file(path)
        raw_blocks = _blocks_from_plain_text(raw_text, page=None, is_md=ext in (".md", ".markdown"))
        if not raw_blocks:
            raise IngestError(f"No readable text was found in {path.name}.")
        pages = None
        file_format = "Markdown" if ext in (".md", ".markdown") else "Text"
        warnings = []
    else:
        accepted = ", ".join(ACCEPTED)
        raise IngestError(f"Unsupported file type {ext!r}. Supported formats: {accepted}.")

    if len(raw_blocks) > MAX_CLAUSES:
        warnings.append(
            f"Document has {len(raw_blocks)} paragraphs; reviewed the first {MAX_CLAUSES}."
        )
        raw_blocks = raw_blocks[:MAX_CLAUSES]

    clauses: list[Clause] = []
    current_section: str | None = None
    word_count = 0
    char_count = 0

    for idx, block in enumerate(raw_blocks, start=1):
        if block.is_heading:
            current_section = block.text[:90]
        location = f"p. {block.page}, ¶{idx}" if block.page is not None else f"¶{idx}"
        word_count += len(block.text.split())
        char_count += len(block.text)
        clauses.append(
            Clause(
                id=f"C{idx:03d}",
                index=idx,
                section=current_section,
                page=block.page,
                paragraph=idx,
                location=location,
                text=block.text,
                is_heading=block.is_heading,
            )
        )

    return IngestedDocument(
        filename=path.name,
        file_format=file_format,
        pages=pages,
        clauses=clauses,
        word_count=word_count,
        char_count=char_count,
        warnings=warnings,
    )
