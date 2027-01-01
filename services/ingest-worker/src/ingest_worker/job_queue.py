"""The job queue (knowledge_jobs): claiming, leases, retries and scheduling.

A worker holds a job through a lease (locked_by + locked_until). If the worker
dies, the lease expires and another worker can claim the job.
"""

from uuid import UUID

from ingest_worker.db import NEXT_SYNC_AT, Conn, fetch_one
from ingest_worker.models import Job

# Delay before each retry, indexed by attempts already made (1-based).
RETRY_BACKOFF_SECONDS = [60, 300, 1800]

STOPPED_RESPONDING = "The sync stopped responding too many times."


def retry_delay(attempts: int) -> int:
    return RETRY_BACKOFF_SECONDS[min(attempts, len(RETRY_BACKOFF_SECONDS)) - 1]


async def claim_job(conn: Conn, worker_id: str, lease_seconds: int, max_attempts: int) -> Job | None:
    """Claims the next runnable job with a lease: a queued job that is due, or a
    running one whose worker died (expired lease) with attempts left. SKIP LOCKED
    makes concurrent claims from several workers exclusive."""
    return await fetch_one(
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
                   next_sync_at = {NEXT_SYNC_AT}
             where id = %s
            """,  # noqa: S608 - only interpolates NEXT_SYNC_AT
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
