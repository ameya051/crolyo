"""One sync of one knowledge source: build version N+1 next to the live version
N, then swap atomically (see plan.py for the per-page rules)."""

import asyncio
from dataclasses import dataclass
from datetime import UTC, datetime

import httpx
import structlog

from ingest_worker import knowledge_store
from ingest_worker.chunk import clean_text, embedding_input
from ingest_worker.config import Settings
from ingest_worker.crawl import CrawlLimits, crawl
from ingest_worker.db import Conn
from ingest_worker.embed import Embedder
from ingest_worker.enums import KnowledgeSourceType
from ingest_worker.errors import PermanentSyncError, SyncError, TransientSyncError
from ingest_worker.extract_file import extract_file
from ingest_worker.logging_setup import log
from ingest_worker.models import Job, Page, PageOutcome, Source, VersionPlan
from ingest_worker.plan import plan_version
from ingest_worker.storage import Storage

# A sync fails (without activating) when more than this share of pages hit
# transient errors, so a site outage never wipes the knowledge base.
MAX_TRANSIENT_SHARE = 0.5


@dataclass
class SyncDependencies:
    """The settings and clients every sync shares."""

    settings: Settings
    http: httpx.AsyncClient
    embedder: Embedder
    storage: Storage


async def _fetch_pages(
    deps: SyncDependencies, source: Source, previous: dict[str, Page]
) -> list[PageOutcome]:
    """Gets the source's current content. File and text sources yield a single page."""
    if source.type is KnowledgeSourceType.URL:
        assert source.url is not None
        limits = CrawlLimits.from_settings(deps.settings)
        return await crawl(deps.http, source.url, previous, follow_links=source.crawl, limits=limits)

    if source.type is KnowledgeSourceType.FILE:
        assert source.storage_path is not None and source.file_name is not None
        data = await deps.storage.download(source.storage_path)
        document = await asyncio.to_thread(extract_file, data, source.file_name)
        return [
            PageOutcome(f"file:{source.file_name}", "ok", title=document.title, markdown=document.markdown)
        ]

    text = clean_text(source.text_content or "")
    if not text:
        raise PermanentSyncError("This text source is empty.")
    return [PageOutcome("text", "ok", title=source.title, markdown=text)]


def _ensure_safe_to_activate(plan: VersionPlan, other_chunks: int, max_chunks: int) -> None:
    """Refuses to activate a version that would lose or overflow the knowledge base."""
    if plan.attempted and plan.transient_failures / plan.attempted > MAX_TRANSIENT_SHARE:
        raise TransientSyncError(
            "Most pages couldn't be reached. We'll keep using the previous version and try again shortly."
        )
    if not plan.chunks:
        raise PermanentSyncError("No readable text was found. Check that the page or file has text content.")
    if other_chunks + len(plan.chunks) > max_chunks:
        raise PermanentSyncError(
            f"This would exceed the {max_chunks:,}-passage limit for a site. "
            "Remove some sources or turn off crawling for this link."
        )


async def _embed_missing(deps: SyncDependencies, plan: VersionPlan, *, final_attempt: bool) -> int:
    """Embeds chunks with no cached vector. Returns how many were embedded."""
    missing = plan.missing_embeddings
    if not missing or not deps.embedder.enabled:
        return 0
    try:
        vectors = await deps.embedder.embed_documents(
            [embedding_input(chunk.title, chunk.content) for chunk in missing]
        )
    except SyncError:
        if not final_attempt:
            raise
        # Last attempt: keep the content searchable by full-text; the next
        # sync fills in the missing embeddings.
        log.warning("sync.embeddings_skipped", missing=len(missing))
        return 0
    plan.fill_embeddings(missing, vectors, deps.embedder.model)
    return len(missing)


async def _delete_replaced_file(deps: SyncDependencies, conn: Conn, source: Source) -> None:
    """Removes the previous upload once a replacement file has gone live."""
    if not source.replaced_storage_path:
        return
    try:
        await deps.storage.delete([source.replaced_storage_path])
        await knowledge_store.clear_replaced_file(conn, source.id, source.replaced_storage_path)
    except httpx.HTTPError:
        log.warning("sync.replaced_file_cleanup_failed")


async def sync_source(deps: SyncDependencies, conn: Conn, job: Job, *, final_attempt: bool) -> None:
    """Runs one sync from start to finish. Raises SyncError when it can't be completed."""
    source = await knowledge_store.load_source(conn, job.source_id)
    if source is None:
        log.info("sync.skipped.source_deleted", source_id=str(job.source_id))
        return

    version = source.active_version + 1
    embedder = deps.embedder
    with structlog.contextvars.bound_contextvars(
        source_id=str(source.id), site_id=str(source.site_id), job_id=str(job.id)
    ):
        log.info("sync.started", version=version, type=source.type.value, kind=job.kind.value)
        await knowledge_store.mark_processing(conn, source)

        previous = await knowledge_store.load_previous_pages(conn, source)
        outcomes = await _fetch_pages(deps, source, previous)
        cache = (
            await knowledge_store.load_embedding_cache(conn, source.id, embedder.model)
            if embedder.enabled
            else {}
        )
        plan = plan_version(
            outcomes,
            previous,
            cache,
            embedder.model,
            datetime.now(UTC),
            chunk_page_urls=source.type is KnowledgeSourceType.URL,
        )

        other_chunks = await knowledge_store.count_other_active_chunks(conn, source.site_id, source.id)
        _ensure_safe_to_activate(plan, other_chunks, deps.settings.max_chunks_per_site)
        embedded = await _embed_missing(deps, plan, final_attempt=final_attempt)

        await knowledge_store.write_and_activate(conn, source, version, plan)
        log.info(
            "sync.activated",
            version=version,
            pages=len(plan.pages),
            chunks=len(plan.chunks),
            changed_pages=plan.changed_pages,
            reused_pages=plan.reused_pages,
            stale_pages=plan.transient_failures,
            embedded=embedded,
        )

        if embedder.enabled:
            conflicts = await knowledge_store.detect_conflicts(
                conn, source.id, deps.settings.conflict_threshold
            )
            if conflicts:
                log.info("sync.conflicts_found", count=conflicts)

        await _delete_replaced_file(deps, conn, source)
