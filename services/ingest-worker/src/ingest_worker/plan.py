"""Builds the next version of a source from fetch outcomes and the live version.

Pure logic (no I/O) so the re-index rules are easy to test:
  * unchanged page (304 or same content hash) -> carry its chunks over
  * changed page -> re-chunk; reuse embeddings for chunk hashes we already have
  * 404/410 or no longer linked -> dropped
  * transient failure -> keep the previous copy, marked stale
"""

from collections.abc import Iterable
from dataclasses import replace
from datetime import datetime
from typing import Any

from ingest_worker.chunk import chunk_document, content_hash
from ingest_worker.models import Chunk, Page, PageOutcome, VersionPlan


def plan_version(
    outcomes: list[PageOutcome],
    previous: dict[str, Page],
    embedding_cache: dict[str, str],
    embedding_model: str,
    now: datetime,
    *,
    chunk_page_urls: bool = True,
) -> VersionPlan:
    """`previous` is the live version's pages by URL; `embedding_cache` maps
    content hashes to vectors made with `embedding_model`."""
    builder = PlanBuilder(previous, embedding_cache, embedding_model, now, chunk_page_urls=chunk_page_urls)
    for outcome in outcomes:
        builder.add(outcome)
    return builder.plan


class PlanBuilder:
    """Applies the re-index rules to one page at a time, adding to `plan`."""

    def __init__(
        self,
        previous: dict[str, Page],
        embedding_cache: dict[str, str],
        embedding_model: str,
        now: datetime,
        *,
        chunk_page_urls: bool,
    ) -> None:
        self.plan = VersionPlan()
        self._previous = previous
        self._embedding_cache = embedding_cache
        self._embedding_model = embedding_model
        self._now = now
        self._chunk_page_urls = chunk_page_urls

    def add(self, outcome: PageOutcome) -> None:
        self.plan.attempted += 1
        previous = self._previous.get(outcome.url)
        match outcome.kind:
            case "ok":
                self._add_fetched(outcome, previous)
            case "not_modified":
                self._add_unchanged(outcome, previous)
            case "transient":
                self._add_unreachable(outcome, previous)
            case "gone":
                pass  # leaving the page out of the plan drops it

    def _add_fetched(self, outcome: PageOutcome, previous: Page | None) -> None:
        page = Page(
            url=outcome.url,
            title=outcome.title or None,
            etag=outcome.etag,
            last_modified=outcome.last_modified,
            content_hash=content_hash(outcome.title, outcome.markdown),
            links=outcome.links,
            stale_since=None,
            last_status=outcome.http_status,
        )
        self.plan.pages.append(page)

        if previous is not None and previous.content_hash == page.content_hash:
            self.plan.reused_pages += 1
            self._add_chunks(previous.chunks)
            return

        self.plan.changed_pages += 1
        page_url = outcome.url if self._chunk_page_urls else None
        self._add_chunks(
            Chunk(page_url, draft.title, draft.content, draft.content_hash)
            for draft in chunk_document(outcome.markdown, outcome.title)
        )

    def _add_unchanged(self, outcome: PageOutcome, previous: Page | None) -> None:
        if previous is None:
            return  # a 304 with no stored copy: there is nothing to carry over
        self.plan.reused_pages += 1
        self._keep_previous(
            previous,
            etag=outcome.etag or previous.etag,
            last_modified=outcome.last_modified or previous.last_modified,
            last_status=outcome.http_status,
            stale_since=None,
        )

    def _add_unreachable(self, outcome: PageOutcome, previous: Page | None) -> None:
        self.plan.transient_failures += 1
        if previous is None:
            return
        self._keep_previous(
            previous,
            last_status=outcome.http_status,
            stale_since=previous.stale_since or self._now,
        )

    def _keep_previous(self, previous: Page, **changes: Any) -> None:
        """Carries the stored page and its chunks over, with `changes` applied to the page."""
        self.plan.pages.append(replace(previous, chunks=[], **changes))
        self._add_chunks(previous.chunks)

    def _add_chunks(self, chunks: Iterable[Chunk]) -> None:
        """Adds copies of the chunks, numbered across the whole source."""
        for chunk in chunks:
            embedding, model = self._current_embedding(chunk)
            self.plan.chunks.append(
                replace(chunk, embedding=embedding, embedding_model=model, chunk_index=len(self.plan.chunks))
            )

    def _current_embedding(self, chunk: Chunk) -> tuple[str | None, str | None]:
        """The chunk's (embedding, model) if made with the current model, else a
        cached one for the same content, else (None, None) so it gets embedded."""
        if chunk.embedding is not None and chunk.embedding_model == self._embedding_model:
            return chunk.embedding, chunk.embedding_model
        cached = self._embedding_cache.get(chunk.content_hash)
        return cached, self._embedding_model if cached else None
