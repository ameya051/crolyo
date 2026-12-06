"""Builds the next version of a source from fetch outcomes and the live version.

Pure logic (no I/O) so the re-index rules are easy to test:
  * unchanged page (304 or same content hash) -> carry its chunks over
  * changed page -> re-chunk; reuse embeddings for chunk hashes we already have
  * 404/410 or no longer linked -> dropped
  * transient failure -> keep the previous copy, marked stale
"""

from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Any, Literal

from ingest_worker.chunk import chunk_document, content_hash

OutcomeKind = Literal["ok", "not_modified", "gone", "transient"]


@dataclass
class PageOutcome:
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
    page_url: str | None
    title: str
    content: str
    content_hash: str
    embedding: str | None = None
    embedding_model: str | None = None
    chunk_index: int = 0


@dataclass
class Page:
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


def plan_version(
    outcomes: list[PageOutcome],
    previous: dict[str, Page],
    embedding_cache: dict[str, str],
    embedding_model: str,
    now: datetime,
    *,
    chunk_page_urls: bool = True,
) -> VersionPlan:
    plan = VersionPlan(attempted=len(outcomes))

    def add_chunks(chunks: Iterable[Chunk]) -> None:
        for chunk in chunks:
            embedding, model = chunk.embedding, chunk.embedding_model
            if embedding is None or model != embedding_model:
                embedding = embedding_cache.get(chunk.content_hash)
                model = embedding_model if embedding else None
            plan.chunks.append(
                replace(chunk, embedding=embedding, embedding_model=model, chunk_index=len(plan.chunks))
            )

    def keep_previous(prev: Page, **changes: Any) -> None:
        plan.pages.append(replace(prev, chunks=[], **changes))
        add_chunks(prev.chunks)

    for outcome in outcomes:
        prev = previous.get(outcome.url)

        if outcome.kind == "ok":
            new_hash = content_hash(outcome.title, outcome.markdown)
            plan.pages.append(
                Page(
                    url=outcome.url,
                    title=outcome.title or None,
                    etag=outcome.etag,
                    last_modified=outcome.last_modified,
                    content_hash=new_hash,
                    links=outcome.links,
                    stale_since=None,
                    last_status=outcome.http_status,
                )
            )
            if prev is not None and prev.content_hash == new_hash:
                plan.reused_pages += 1
                add_chunks(prev.chunks)
            else:
                plan.changed_pages += 1
                page_url = outcome.url if chunk_page_urls else None
                add_chunks(
                    Chunk(page_url, draft.title, draft.content, draft.content_hash)
                    for draft in chunk_document(outcome.markdown, outcome.title)
                )

        elif outcome.kind == "not_modified" and prev is not None:
            plan.reused_pages += 1
            keep_previous(
                prev,
                etag=outcome.etag or prev.etag,
                last_modified=outcome.last_modified or prev.last_modified,
                last_status=outcome.http_status,
                stale_since=None,
            )

        elif outcome.kind == "transient":
            plan.transient_failures += 1
            if prev is not None:
                keep_previous(prev, last_status=outcome.http_status, stale_since=prev.stale_since or now)

        # "gone" (and a 304 with nothing to carry over) drops the page.

    return plan
