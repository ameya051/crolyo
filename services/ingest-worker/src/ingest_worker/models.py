"""The data types passed between the worker's modules.

A sync turns a Source into PageOutcomes (what fetching found), and those into
a VersionPlan (the Pages and Chunks to store as the next version).
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal
from uuid import UUID

from ingest_worker.enums import KnowledgeJobKind, KnowledgeSourceType


@dataclass
class Job:
    """A claimed row of knowledge_jobs: one request to sync a source."""

    id: UUID
    source_id: UUID
    kind: KnowledgeJobKind
    attempts: int  # includes the current one

    def __post_init__(self) -> None:
        self.kind = KnowledgeJobKind(self.kind)


@dataclass
class Source:
    """A row of knowledge_sources: a link, an uploaded file or pasted text."""

    id: UUID
    site_id: UUID
    type: KnowledgeSourceType
    title: str
    url: str | None
    crawl: bool
    storage_path: str | None
    replaced_storage_path: str | None
    file_name: str | None
    text_content: str | None
    active_version: int
    sync_interval_hours: int | None

    def __post_init__(self) -> None:
        self.type = KnowledgeSourceType(self.type)


# ok: we have the page's current content.
# not_modified: the site says our stored copy is still current (HTTP 304).
# gone: the page no longer exists or can't be used, so it should be dropped.
# transient: we couldn't reach it this time, so the stored copy should stay.
OutcomeKind = Literal["ok", "not_modified", "gone", "transient"]


@dataclass
class PageOutcome:
    """What happened when we fetched one page. Only "ok" outcomes have content."""

    url: str
    kind: OutcomeKind
    http_status: int | None = None
    title: str = ""
    markdown: str = ""
    etag: str | None = None
    last_modified: str | None = None
    links: list[str] = field(default_factory=list)


@dataclass
class Chunk:
    """A searchable passage of a page. `embedding` is in pgvector text form."""

    page_url: str | None
    title: str
    content: str
    content_hash: str
    embedding: str | None = None
    embedding_model: str | None = None
    chunk_index: int = 0


@dataclass
class Page:
    """A stored page. File and text sources have exactly one."""

    url: str
    title: str | None
    etag: str | None
    last_modified: str | None
    content_hash: str
    links: list[str]
    stale_since: datetime | None
    last_status: int | None = None
    # Only filled for pages loaded from the live version; a plan keeps its
    # chunks in VersionPlan.chunks so they can be numbered across the source.
    chunks: list[Chunk] = field(default_factory=list)


@dataclass
class VersionPlan:
    """Everything to store as a source's next version, plus counts for checks and logs."""

    pages: list[Page] = field(default_factory=list)
    chunks: list[Chunk] = field(default_factory=list)
    attempted: int = 0
    transient_failures: int = 0
    changed_pages: int = 0
    reused_pages: int = 0

    @property
    def missing_embeddings(self) -> list[Chunk]:
        return [chunk for chunk in self.chunks if chunk.embedding is None]

    def fill_embeddings(self, chunks: list[Chunk], vectors: list[str], model: str) -> None:
        for chunk, vector in zip(chunks, vectors, strict=True):
            chunk.embedding = vector
            chunk.embedding_model = model
