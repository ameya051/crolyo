"""Heading-aware, token-bounded chunking with stable content hashes."""

import hashlib
import math
import re
import unicodedata
from dataclasses import dataclass
from typing import cast

import semchunk

CHUNK_TOKENS = 400
CHUNK_OVERLAP = 0.15
MIN_CHUNK_CHARS = 20
MAX_TITLE_CHARS = 500

HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
FENCE = re.compile(r"^\s*(```|~~~)")


def count_tokens(text: str) -> int:
    """Approximate token count (~4 chars per token). Good enough for sizing
    chunks, and needs no tokenizer download at runtime."""
    return max(1, math.ceil(len(text) / 4))


def normalize_for_hash(text: str) -> str:
    """Whitespace and Unicode-form changes shouldn't count as content changes."""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", text)).strip()


def content_hash(title: str, content: str) -> str:
    payload = f"{normalize_for_hash(title)}\n{normalize_for_hash(content)}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def embedding_input(title: str, content: str) -> str:
    """The exact text sent to the embedder. Cached embeddings are keyed on it."""
    return f"{title}\n\n{content}" if title else content


def clean_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\x00", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


@dataclass
class Section:
    """Text under one heading. `path` is its headings, outermost first."""

    path: list[str]
    body: str


@dataclass
class ChunkDraft:
    title: str
    content: str
    content_hash: str


def split_sections(markdown: str) -> list[Section]:
    """Splits on headings, ignoring "#" lines inside code fences."""
    sections: list[Section] = []
    open_headings: list[tuple[int, str]] = []  # (level, text), outermost first
    buffer: list[str] = []
    in_fence = False

    def flush() -> None:
        body = "\n".join(buffer).strip()
        if body or open_headings:
            sections.append(Section(path=[title for _, title in open_headings], body=body))
        buffer.clear()

    for line in markdown.splitlines():
        if FENCE.match(line):
            in_fence = not in_fence
        match = None if in_fence else HEADING.match(line)
        if match:
            flush()
            level = len(match.group(1))
            # A heading closes every open one at its own level or deeper.
            while open_headings and open_headings[-1][0] >= level:
                open_headings.pop()
            open_headings.append((level, match.group(2).strip()))
        else:
            buffer.append(line)
    flush()
    return sections


def _split(body: str) -> list[str]:
    """Splits an oversized section into overlapping pieces of up to CHUNK_TOKENS."""
    pieces = semchunk.chunk(  # type: ignore[attr-defined]
        body, chunk_size=CHUNK_TOKENS, token_counter=count_tokens, overlap=CHUNK_OVERLAP
    )
    return cast(list[str], pieces)


def _headings_below_title(section: Section, doc_title: str) -> list[str]:
    """The section's headings, minus a top one that just repeats the document title."""
    headings = [heading for heading in section.path if heading]
    if headings and doc_title and headings[0].casefold() == doc_title.casefold():
        return headings[1:]
    return headings


def _chunk_title(doc_title: str, headings: list[str]) -> str:
    """A breadcrumb such as "FAQ > Shipping > Canada"."""
    return " > ".join(part for part in [doc_title, *headings] if part)[:MAX_TITLE_CHARS]


def _is_too_short(content: str, headings: list[str]) -> bool:
    """Counts the heading too, so short answers under a descriptive one
    ("Do you ship to Canada?" / "Yes.") are kept."""
    heading = headings[-1] if headings else ""
    return len(content) + len(heading) < MIN_CHUNK_CHARS


def chunk_document(markdown: str, doc_title: str) -> list[ChunkDraft]:
    """Splits a document on headings, and long sections further by size."""
    drafts: list[ChunkDraft] = []
    doc_title = doc_title.strip()
    for section in split_sections(clean_text(markdown)):
        if not section.body:
            continue
        headings = _headings_below_title(section, doc_title)
        title = _chunk_title(doc_title, headings)
        pieces = _split(section.body) if count_tokens(section.body) > CHUNK_TOKENS else [section.body]
        for piece in pieces:
            content = piece.strip()
            if not _is_too_short(content, headings):
                drafts.append(ChunkDraft(title, content, content_hash(title, content)))
    return drafts
