"""Text extraction for uploaded documents: PDF, DOCX, TXT and Markdown.

Output is Markdown so the chunker can split on headings.
"""

import io
import re
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Any

import pdfplumber
import pypdfium2
from charset_normalizer import from_bytes
from docx import Document as load_docx
from docx.table import Table
from docx.text.paragraph import Paragraph

from ingest_worker.chunk import clean_text
from ingest_worker.errors import PermanentSyncError

# Table detection is the slow part of PDF parsing; skip it on very long files.
MAX_PDF_PAGES_FOR_TABLES = 100
MIN_CHARS_PER_PAGE = 20


@dataclass
class ExtractedDocument:
    title: str
    markdown: str


def _markdown_table(rows: Iterable[Iterable[Any]]) -> str:
    cleaned = [
        [re.sub(r"\s+", " ", str(cell or "")).strip().replace("|", "\\|") for cell in row] for row in rows
    ]
    cleaned = [row for row in cleaned if any(row)]
    if not cleaned:
        return ""
    width = max(len(row) for row in cleaned)
    cleaned = [row + [""] * (width - len(row)) for row in cleaned]
    header, *body = cleaned
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * width]
    lines += ["| " + " | ".join(row) + " |" for row in body]
    return "\n".join(lines)


def _inside(obj: dict[str, Any], bbox: tuple[float, float, float, float]) -> bool:
    x0, top, x1, bottom = bbox
    return bool(
        obj.get("x0", 0) >= x0
        and obj.get("x1", 0) <= x1
        and obj.get("top", 0) >= top
        and obj.get("bottom", 0) <= bottom
    )


def _pdfium_page_text(pdf: Any, index: int) -> str:
    page = pdf[index]
    textpage = page.get_textpage()
    try:
        return str(textpage.get_text_range())
    finally:
        textpage.close()
        page.close()


def _split_tables(plumber_page: Any) -> tuple[str, list[str]] | None:
    """For a page with tables: its text outside the tables (so cells aren't
    duplicated) and the tables as Markdown. None when the page has no tables."""
    found = plumber_page.find_tables()
    if not found:
        return None
    boxes = [table.bbox for table in found]
    outside = plumber_page.filter(lambda obj: not any(_inside(obj, box) for box in boxes))
    tables = [md for md in (_markdown_table(table.extract()) for table in found) if md]
    return outside.extract_text() or "", tables


def extract_pdf(data: bytes, title: str) -> ExtractedDocument:
    try:
        pdf = pypdfium2.PdfDocument(data)
    except pypdfium2.PdfiumError as error:
        raise PermanentSyncError(
            "This PDF couldn't be opened. It may be damaged or password protected."
        ) from error

    sections: list[str] = []
    total_chars = 0
    page_count = len(pdf)
    plumber = pdfplumber.open(io.BytesIO(data)) if page_count <= MAX_PDF_PAGES_FOR_TABLES else None
    try:
        for index in range(page_count):
            split = _split_tables(plumber.pages[index]) if plumber is not None else None
            text, tables = split if split is not None else (_pdfium_page_text(pdf, index), [])

            body = clean_text(text)
            total_chars += len(body) + sum(len(table) for table in tables)
            parts = [part for part in [body, *tables] if part]
            if parts:
                sections.append(f"## Page {index + 1}\n\n" + "\n\n".join(parts))
    finally:
        if plumber is not None:
            plumber.close()
        pdf.close()

    if total_chars < max(50, MIN_CHARS_PER_PAGE * page_count):
        raise PermanentSyncError(
            "This PDF has no selectable text (it may be a scan). Scanned PDFs aren't supported yet."
        )
    return ExtractedDocument(title=title, markdown="\n\n".join(sections))


def _iter_docx_blocks(document: Any) -> Iterable[Paragraph | Table]:
    """Paragraphs and tables in document order (python-docx lists them separately)."""
    body = document.element.body
    for child in body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            yield Paragraph(child, document)
        elif tag == "tbl":
            yield Table(child, document)


def _markdown_paragraph(paragraph: Paragraph) -> str:
    """Uses the paragraph's Word style to pick a heading, list item or plain text."""
    text = paragraph.text.strip()
    if not text:
        return ""
    style = (paragraph.style.name if paragraph.style is not None else "") or ""
    if style == "Title":
        return f"# {text}"
    if heading := re.match(r"Heading (\d)", style):
        level = min(int(heading.group(1)), 6)
        return f"{'#' * level} {text}"
    if "List" in style:
        return f"- {text}"
    return text


def extract_docx(data: bytes, title: str) -> ExtractedDocument:
    try:
        document = load_docx(io.BytesIO(data))
    except Exception as error:  # python-docx raises several unrelated types for bad files
        raise PermanentSyncError(
            "This Word document couldn't be opened. Save it as .docx and try again."
        ) from error

    blocks: list[str] = []
    for block in _iter_docx_blocks(document):
        if isinstance(block, Table):
            blocks.append(_markdown_table([cell.text for cell in row.cells] for row in block.rows))
        else:
            blocks.append(_markdown_paragraph(block))
    markdown = clean_text("\n\n".join(block for block in blocks if block))
    if not markdown:
        raise PermanentSyncError("This Word document doesn't contain any text.")
    return ExtractedDocument(title=title, markdown=markdown)


def guess_text(data: bytes) -> str | None:
    """Decodes UTF-8, or else the most likely encoding. None if nothing fits."""
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        best = from_bytes(data).best()
        return str(best) if best is not None else None


def decode_text(data: bytes) -> str:
    text = guess_text(data)
    if text is None:
        raise PermanentSyncError("This text file's encoding couldn't be detected. Save it as UTF-8.")
    return text


def extract_file(data: bytes, file_name: str) -> ExtractedDocument:
    path = PurePosixPath(file_name)
    title = path.stem or file_name
    extension = path.suffix.lower().lstrip(".")
    if extension == "pdf":
        return extract_pdf(data, title)
    if extension == "docx":
        return extract_docx(data, title)
    if extension in ("txt", "md", "markdown"):
        text = clean_text(decode_text(data))
        if not text:
            raise PermanentSyncError("This file is empty.")
        return ExtractedDocument(title=title, markdown=text)
    raise PermanentSyncError("Unsupported file type. Upload a PDF, Word (.docx), text or Markdown file.")
