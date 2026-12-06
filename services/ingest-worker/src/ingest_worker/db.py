"""Queries for the ingest worker. Connections are autocommit; multi-statement writes use
explicit transactions."""

from dataclasses import asdict, dataclass
from typing import Literal, LiteralString
from uuid import UUID

from psycopg import AsyncConnection
from psycopg.abc import Params
from psycopg.rows import DictRow, class_row

from ingest_worker.enums import KnowledgeJobKind, KnowledgeSourceType
from ingest_worker.plan import Chunk, Page, VersionPlan

Conn = AsyncConnection[DictRow]

# Delay before each retry, indexed by attempts already made (1-based).
RETRY_BACKOFF_SECONDS = [60, 300, 1800]

STOPPED_RESPONDING = "The sync stopped responding too many times."

# When a source should next re-sync once a sync attempt ends: scheduled URL
# sources get a fresh interval, everything else is never re-synced automatically.
_NEXT_SYNC_AT = """case when type = 'url' and sync_interval_hours is not null
                        then now() + make_interval(hours => sync_interval_hours) end"""


@dataclass
class Job:
    id: UUID
    source_id: UUID
    kind: KnowledgeJobKind
    attempts: int

    def __post_init__(self) -> None:
        self.kind = KnowledgeJobKind(self.kind)


@dataclass
class Source:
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


async def _fetch_one[T](conn: Conn, cls: type[T], query: LiteralString, params: Params) -> T | None:
    async with conn.cursor(row_factory=class_row(cls)) as cursor:
        await cursor.execute(query, params)
        return await cursor.fetchone()


async def _fetch_all[T](conn: Conn, cls: type[T], query: LiteralString, params: Params) -> list[T]:
    async with conn.cursor(row_factory=class_row(cls)) as cursor:
        await cursor.execute(query, params)
        return await cursor.fetchall()


async def _delete_versions(conn: Conn, source_id: UUID, op: Literal[">", "<>"], version: int) -> None:
    """Deletes a source's pages and chunks whose version is `op` the given one."""
    for table in ("knowledge_chunks", "knowledge_pages"):
        await conn.execute(
            f"delete from public.{table} where source_id = %s and version {op} %s",  # noqa: S608
            (source_id, version),
        )


def retry_delay(attempts: int) -> int:
    return RETRY_BACKOFF_SECONDS[min(attempts, len(RETRY_BACKOFF_SECONDS)) - 1]


async def fail_exhausted_jobs(conn: Conn, max_attempts: int) -> int:
    """Fails jobs whose worker died (expired lease) on their last allowed attempt,
    along with their sources. Returns how many sources were failed."""
    cursor = await conn.execute(
        """
        with exhausted as (
          update public.knowledge_jobs
             set status = 'failed',
                 error = coalesce(error, %(message)s),
                 locked_by = null,
                 locked_until = null,
                 finished_at = now(),
                 updated_at = now()
           where status = 'running'
             and locked_until < now()
             and attempts >= %(max_attempts)s
          returning source_id
        )
        update public.knowledge_sources ks
           set status = 'failed', error = %(message)s, updated_at = now()
          from exhausted
         where ks.id = exhausted.source_id
        returning ks.id
        """,
        {"message": STOPPED_RESPONDING, "max_attempts": max_attempts},
    )
    return len(await cursor.fetchall())


async def claim_job(conn: Conn, worker_id: str, lease_seconds: int, max_attempts: int) -> Job | None:
    """Claims the next runnable job with a lease: a queued job that is due, or a
    running one whose worker died (expired lease) with attempts left. SKIP LOCKED
    makes concurrent claims from several workers exclusive."""
    return await _fetch_one(
        conn,
        Job,
        """
        with candidate as (
          select id
            from public.knowledge_jobs
           where (status = 'queued' and run_after <= now())
              or (status = 'running' and locked_until < now() and attempts < %(max_attempts)s)
           order by run_after
           for update skip locked
           limit 1
        )
        update public.knowledge_jobs j
           set status = 'running',
               locked_by = %(worker_id)s,
               locked_until = now() + make_interval(secs => %(lease_seconds)s),
               attempts = j.attempts + 1,
               updated_at = now()
          from candidate
         where j.id = candidate.id
        returning j.id, j.source_id, j.kind, j.attempts
        """,
        {"worker_id": worker_id, "lease_seconds": lease_seconds, "max_attempts": max_attempts},
    )


async def renew_lease(conn: Conn, job_id: UUID, worker_id: str, lease_seconds: int) -> bool:
    cursor = await conn.execute(
        """
        update public.knowledge_jobs
           set locked_until = now() + make_interval(secs => %s), updated_at = now()
         where id = %s and locked_by = %s and status = 'running'
        """,
        (lease_seconds, job_id, worker_id),
    )
    return cursor.rowcount == 1


async def complete_job(conn: Conn, job: Job, worker_id: str) -> None:
    """Marks the job done, or re-queues it when a re-run was requested mid-flight."""
    cursor = await conn.execute(
        """
        update public.knowledge_jobs
           set status = (
                 case when rerun_requested then 'queued' else 'done' end
               )::public.knowledge_job_status,
               attempts = case when rerun_requested then 0 else attempts end,
               finished_at = case when rerun_requested then null else now() end,
               run_after = now(),
               rerun_requested = false,
               locked_by = null,
               locked_until = null,
               error = null,
               updated_at = now()
         where id = %s and locked_by = %s
        returning status
        """,
        (job.id, worker_id),
    )
    row = await cursor.fetchone()
    if row is not None and row["status"] == "queued":
        await conn.execute("select pg_notify('knowledge_jobs', %s)", (str(job.id),))


async def fail_job(
    conn: Conn, job: Job, worker_id: str, message: str, *, retryable: bool, max_attempts: int
) -> bool:
    """Retries with backoff while attempts remain; otherwise fails the job and
    the source. Returns True if the job will be retried."""
    async with conn.transaction():
        cursor = await conn.execute(
            "select rerun_requested from public.knowledge_jobs where id = %s and locked_by = %s for update",
            (job.id, worker_id),
        )
        row = await cursor.fetchone()
        if row is None:
            return False  # lease lost; another worker owns the job now

        rerun = row["rerun_requested"]
        if rerun or (retryable and job.attempts < max_attempts):
            delay = 0 if rerun else retry_delay(job.attempts)
            await conn.execute(
                """
                update public.knowledge_jobs
                   set status = 'queued',
                       attempts = case when rerun_requested then 0 else attempts end,
                       rerun_requested = false,
                       run_after = now() + make_interval(secs => %s),
                       locked_by = null, locked_until = null, error = %s, updated_at = now()
                 where id = %s
                """,
                (delay, message, job.id),
            )
            return True

        await conn.execute(
            """
            update public.knowledge_jobs
               set status = 'failed', locked_by = null, locked_until = null, error = %s,
                   finished_at = now(), updated_at = now()
             where id = %s
            """,
            (message, job.id),
        )
        await conn.execute(
            f"""
            update public.knowledge_sources
               set status = 'failed', error = %s, updated_at = now(),
                   next_sync_at = {_NEXT_SYNC_AT}
             where id = %s
            """,  # noqa: S608 - only interpolates _NEXT_SYNC_AT
            (message, job.source_id),
        )
        return False


async def release_job(conn: Conn, job: Job, worker_id: str) -> None:
    """Hands a job back on shutdown without counting the interrupted attempt."""
    await conn.execute(
        """
        update public.knowledge_jobs
           set status = 'queued', locked_by = null, locked_until = null,
               attempts = greatest(attempts - 1, 0), run_after = now(), updated_at = now()
         where id = %s and locked_by = %s and status = 'running'
        """,
        (job.id, worker_id),
    )


async def load_source(conn: Conn, source_id: UUID) -> Source | None:
    return await _fetch_one(
        conn,
        Source,
        """
        select id, site_id, type, title, url, crawl, storage_path, replaced_storage_path, file_name,
               text_content, active_version, sync_interval_hours
          from public.knowledge_sources where id = %s
        """,
        (source_id,),
    )


async def mark_processing(conn: Conn, source: Source) -> None:
    await conn.execute(
        "update public.knowledge_sources set status = 'processing', updated_at = now() where id = %s",
        (source.id,),
    )
    # Clean up rows from an earlier attempt that never activated.
    await _delete_versions(conn, source.id, ">", source.active_version)


async def load_previous_pages(conn: Conn, source: Source) -> dict[str, Page]:
    """The live version's pages, keyed by URL, each with its chunks in order."""
    if source.active_version == 0:
        return {}
    params = (source.id, source.active_version)
    pages = await _fetch_all(
        conn,
        Page,
        """
        select url, title, etag, last_modified, content_hash, coalesce(links, '{}') as links, stale_since
          from public.knowledge_pages where source_id = %s and version = %s
        """,
        params,
    )
    by_url = {page.url: page for page in pages}
    cursor = await conn.execute(
        """
        select p.url as page_key, c.page_url, c.title, c.content, c.content_hash,
               c.embedding::text as embedding, c.embedding_model
          from public.knowledge_chunks c
          join public.knowledge_pages p
            on p.source_id = c.source_id and p.version = c.version
           and p.url = coalesce(c.page_url, p.url)
         where c.source_id = %s and c.version = %s
         order by c.chunk_index
        """,
        params,
    )
    for row in await cursor.fetchall():
        page = by_url.get(row.pop("page_key"))
        if page is not None:
            page.chunks.append(Chunk(**row))
    return by_url


async def load_embedding_cache(conn: Conn, source_id: UUID, model: str) -> dict[str, str]:
    cursor = await conn.execute(
        """
        select distinct on (content_hash) content_hash, embedding::text as embedding
          from public.knowledge_chunks
         where source_id = %s and embedding_model = %s and embedding is not null
        """,
        (source_id, model),
    )
    return {row["content_hash"]: row["embedding"] for row in await cursor.fetchall()}


async def count_other_active_chunks(conn: Conn, site_id: UUID, source_id: UUID) -> int:
    cursor = await conn.execute(
        """
        select count(*) as total
          from public.knowledge_chunks c
          join public.knowledge_sources s on s.id = c.source_id and c.version = s.active_version
         where c.site_id = %s and c.source_id <> %s
        """,
        (site_id, source_id),
    )
    row = await cursor.fetchone()
    return int(row["total"]) if row else 0


async def write_and_activate(conn: Conn, source: Source, version: int, plan: VersionPlan) -> None:
    """Inserts the new version and makes it live in one transaction."""
    async with conn.transaction():
        keys = {"source_id": source.id, "site_id": source.site_id, "version": version}
        async with conn.cursor() as cursor:
            await cursor.executemany(
                """
                insert into public.knowledge_pages
                  (source_id, version, url, title, etag, last_modified, content_hash, links,
                   last_status, stale_since)
                values (%(source_id)s, %(version)s, %(url)s, %(title)s, %(etag)s, %(last_modified)s,
                        %(content_hash)s, %(links)s, %(last_status)s, %(stale_since)s)
                """,
                [{**keys, **asdict(page)} for page in plan.pages],
            )
            await cursor.executemany(
                """
                insert into public.knowledge_chunks
                  (source_id, site_id, version, page_url, title, content, chunk_index, content_hash,
                   embedding, embedding_model)
                values (%(source_id)s, %(site_id)s, %(version)s, %(page_url)s, %(title)s, %(content)s,
                        %(chunk_index)s, %(content_hash)s, %(embedding)s::extensions.vector,
                        %(embedding_model)s)
                """,
                [{**keys, **asdict(chunk)} for chunk in plan.chunks],
            )
        # Make N+1 live, then drop every other version. The counts come from the
        # plan: this transaction inserted every row at N+1, and mark_processing()
        # already cleared any leftovers from an earlier failed attempt.
        await conn.execute(
            f"""
            update public.knowledge_sources
               set active_version = %(version)s,
                   status = 'ready',
                   error = null,
                   last_synced_at = now(),
                   next_sync_at = {_NEXT_SYNC_AT},
                   page_count = %(page_count)s,
                   chunk_count = %(chunk_count)s,
                   updated_at = now()
             where id = %(source_id)s
            """,  # noqa: S608 - only interpolates _NEXT_SYNC_AT
            {
                "source_id": source.id,
                "version": version,
                "page_count": len(plan.pages),
                "chunk_count": len(plan.chunks),
            },
        )
        await _delete_versions(conn, source.id, "<>", version)


async def detect_conflicts(conn: Conn, source_id: UUID, threshold: float) -> int:
    """Flags chunks of a source's active version that are near-duplicates of a
    different source's active chunk with different content (possible stale or
    contradictory information). Returns the number of new conflicts."""
    cursor = await conn.execute(
        """
        insert into public.knowledge_conflicts (site_id, chunk_id, other_chunk_id, similarity)
        select c.site_id, c.id, n.id, n.similarity
          from public.knowledge_chunks c
          join public.knowledge_sources s on s.id = c.source_id and c.version = s.active_version
          cross join lateral (
            select o.id,
                   (1 - (o.embedding operator(extensions.<=>) c.embedding))::real as similarity
              from public.knowledge_chunks o
              join public.knowledge_sources os
                on os.id = o.source_id and o.version = os.active_version
             where o.site_id = c.site_id
               and o.source_id <> c.source_id
               and o.content_hash <> c.content_hash
               and o.embedding is not null
               and o.embedding_model = c.embedding_model
             order by o.embedding operator(extensions.<=>) c.embedding
             limit 1
          ) n
         where c.source_id = %s
           and c.embedding is not null
           and n.similarity >= %s::real
        on conflict (chunk_id, other_chunk_id) do nothing
        """,
        (source_id, threshold),
    )
    # rowcount excludes rows skipped by ON CONFLICT DO NOTHING.
    return max(cursor.rowcount, 0)


async def clear_replaced_file(conn: Conn, source_id: UUID, path: str) -> None:
    await conn.execute(
        """
        update public.knowledge_sources set replaced_storage_path = null
         where id = %s and replaced_storage_path = %s
        """,
        (source_id, path),
    )


async def enqueue_due_syncs(conn: Conn) -> int:
    """Queues scheduled re-crawls for URL sources that are due and idle."""
    cursor = await conn.execute(
        """
        select public.enqueue_knowledge_job(s.id, 'sync')
          from public.knowledge_sources s
         where s.type = 'url'
           and s.sync_interval_hours is not null
           and s.next_sync_at <= now()
           and not exists (
             select 1 from public.knowledge_jobs j
              where j.source_id = s.id and j.status in ('queued', 'running')
           )
        """
    )
    return len(await cursor.fetchall())


async def enqueue_reembed_all(conn: Conn, model: str) -> int:
    """Queues re-embedding for sources with chunks missing the current model's embeddings."""
    cursor = await conn.execute(
        """
        select public.enqueue_knowledge_job(s.id, 'reembed')
          from public.knowledge_sources s
         where exists (
           select 1 from public.knowledge_chunks c
            where c.source_id = s.id and c.version = s.active_version
              and (c.embedding is null or c.embedding_model is distinct from %s)
         )
        """,
        (model,),
    )
    return len(await cursor.fetchall())
