"""Knowledge sources and their versioned pages and chunks.

Each sync writes version N+1 next to the live version N, and
write_and_activate() swaps them in one transaction.
"""

from dataclasses import asdict
from typing import Literal
from uuid import UUID

from ingest_worker.db import NEXT_SYNC_AT, Conn, fetch_all, fetch_one
from ingest_worker.models import Chunk, Page, Source, VersionPlan


async def load_source(conn: Conn, source_id: UUID) -> Source | None:
    return await fetch_one(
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
    pages = await fetch_all(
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
                   next_sync_at = {NEXT_SYNC_AT},
                   page_count = %(page_count)s,
                   chunk_count = %(chunk_count)s,
                   updated_at = now()
             where id = %(source_id)s
            """,  # noqa: S608 - only interpolates NEXT_SYNC_AT
            {
                "source_id": source.id,
                "version": version,
                "page_count": len(plan.pages),
                "chunk_count": len(plan.chunks),
            },
        )
        await _delete_versions(conn, source.id, "<>", version)


async def _delete_versions(conn: Conn, source_id: UUID, op: Literal[">", "<>"], version: int) -> None:
    """Deletes a source's pages and chunks whose version is `op` the given one."""
    for table in ("knowledge_chunks", "knowledge_pages"):
        await conn.execute(
            f"delete from public.{table} where source_id = %s and version {op} %s",  # noqa: S608
            (source_id, version),
        )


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
