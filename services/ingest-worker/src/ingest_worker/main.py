"""Worker entrypoint: claims jobs from Postgres (LISTEN/NOTIFY + polling),
runs them with bounded concurrency, schedules re-crawls and drains on SIGTERM."""

import asyncio
import contextlib
import signal
from pathlib import Path

import httpx
from psycopg import AsyncConnection
from psycopg.rows import DictRow, dict_row
from psycopg_pool import AsyncConnectionPool

from ingest_worker import job_queue
from ingest_worker.config import Settings
from ingest_worker.db import Conn
from ingest_worker.embed import Embedder
from ingest_worker.errors import SyncError, TransientSyncError
from ingest_worker.logging_setup import (
    configure_logging,
    configure_posthog_logging,
    log,
    posthog_log,
    shutdown_posthog_logging,
)
from ingest_worker.models import Job
from ingest_worker.pipeline import SyncDependencies, sync_source
from ingest_worker.storage import Storage

CHANNEL = "knowledge_jobs"


def _as_sync_error(error: Exception, job: Job) -> SyncError:
    """Unexpected exceptions become a generic retryable error the owner can see."""
    if isinstance(error, SyncError):
        return error
    log.exception("job.crashed", job_id=str(job.id), source_id=str(job.source_id))
    return TransientSyncError("Something went wrong while syncing. We'll try again.")


class Worker:
    """Claims and runs jobs until told to stop.

    run() is the main loop. Alongside it run two background tasks
    (listen_for_jobs, run_scheduler) and, for each claimed job, a run_job task.
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.pool: AsyncConnectionPool[Conn] = AsyncConnectionPool(
            settings.database_url,
            min_size=1,
            max_size=settings.worker_concurrency + 2,
            kwargs={"autocommit": True, "row_factory": dict_row},
            connection_class=AsyncConnection[DictRow],
            open=False,
        )
        self.http = httpx.AsyncClient(http2=False, headers={"Accept-Encoding": "gzip, deflate"})
        self.deps = SyncDependencies(
            settings,
            self.http,
            Embedder(settings, self.http),
            Storage(settings, self.http),
        )
        self.wake = asyncio.Event()  # set on NOTIFY, a finished job, or stop()
        self.stopping = asyncio.Event()
        self.running: dict[asyncio.Task[None], Job] = {}

    def stop(self) -> None:
        self.stopping.set()
        self.wake.set()

    def heartbeat(self) -> None:
        """Shows healthcheck.py that the main loop is still turning."""
        Path(self.settings.heartbeat_path).touch()

    async def listen_for_jobs(self) -> None:
        """Wakes the claim loop as soon as a job is enqueued."""
        delay = 1.0
        while not self.stopping.is_set():
            try:
                async with await AsyncConnection.connect(self.settings.database_url, autocommit=True) as conn:
                    await conn.execute(f"LISTEN {CHANNEL}")
                    log.info("worker.listen.connected")
                    delay = 1.0
                    while not self.stopping.is_set():
                        async for _ in conn.notifies(timeout=5.0):
                            self.wake.set()
            except Exception as error:  # keep listening through DB restarts
                log.warning("worker.listen.disconnected", error=type(error).__name__)
                await asyncio.sleep(delay)
                delay = min(delay * 2, 30.0)

    async def run_scheduler(self) -> None:
        """Periodically queues due re-syncs and fails jobs that ran out of attempts."""
        while not self.stopping.is_set():
            try:
                async with self.pool.connection() as conn:
                    exhausted = await job_queue.fail_exhausted_jobs(conn, self.settings.max_attempts)
                    queued = await job_queue.enqueue_due_syncs(conn)
                if exhausted:
                    log.warning("worker.schedule.failed_exhausted", count=exhausted)
                if queued:
                    log.info("worker.schedule.enqueued", count=queued)
            except Exception as error:
                log.error("worker.schedule.failed", error=type(error).__name__)
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self.stopping.wait(), self.settings.schedule_interval_seconds)

    async def renew_lease_until_done(self, job: Job) -> None:
        """Runs next to the job, which cancels it on finishing."""
        while True:
            await asyncio.sleep(self.settings.lease_renew_seconds)
            async with self.pool.connection() as conn:
                if not await job_queue.renew_lease(
                    conn, job.id, self.settings.worker_id, self.settings.lease_seconds
                ):
                    log.warning("worker.lease.lost", job_id=str(job.id))
                    return

    async def run_job(self, job: Job) -> None:
        lease = asyncio.create_task(self.renew_lease_until_done(job))
        try:
            await self.sync_and_record_result(job)
        finally:
            lease.cancel()
            self.wake.set()  # free slot: try to claim more

    async def sync_and_record_result(self, job: Job) -> None:
        final_attempt = job.attempts >= self.settings.max_attempts
        async with self.pool.connection() as conn:
            try:
                await sync_source(self.deps, conn, job, final_attempt=final_attempt)
            except Exception as error:
                await self.record_failure(conn, job, _as_sync_error(error, job))
                return
            await job_queue.complete_job(conn, job, self.settings.worker_id)
        log.info("job.completed", job_id=str(job.id), source_id=str(job.source_id))
        posthog_log.info("knowledge_sync_completed", extra={"job_kind": job.kind.value})

    async def record_failure(self, conn: Conn, job: Job, error: SyncError) -> None:
        will_retry = await job_queue.fail_job(
            conn,
            job,
            self.settings.worker_id,
            error.user_message,
            retryable=error.retryable,
            max_attempts=self.settings.max_attempts,
        )
        log.warning(
            "job.failed",
            job_id=str(job.id),
            source_id=str(job.source_id),
            retryable=error.retryable,
            will_retry=will_retry,
            reason=error.user_message,
        )

    async def claim_available(self) -> None:
        """Starts queued jobs until every slot is busy or the queue is empty."""
        while len(self.running) < self.settings.worker_concurrency and not self.stopping.is_set():
            async with self.pool.connection() as conn:
                job = await job_queue.claim_job(
                    conn, self.settings.worker_id, self.settings.lease_seconds, self.settings.max_attempts
                )
            if job is None:
                return
            log.info("job.claimed", job_id=str(job.id), source_id=str(job.source_id), attempt=job.attempts)
            task = asyncio.create_task(self.run_job(job))
            self.running[task] = job
            task.add_done_callback(self.running.pop)

    async def run(self) -> None:
        await self.pool.open(wait=True)
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGTERM, signal.SIGINT):
            loop.add_signal_handler(sig, self.stop)

        background = [asyncio.create_task(self.listen_for_jobs()), asyncio.create_task(self.run_scheduler())]
        log.info(
            "worker.started", worker_id=self.settings.worker_id, concurrency=self.settings.worker_concurrency
        )
        posthog_log.info("knowledge_worker_started", extra={"concurrency": self.settings.worker_concurrency})
        try:
            while not self.stopping.is_set():
                self.heartbeat()
                # Clear before claiming so a wake-up that arrives mid-claim isn't lost.
                self.wake.clear()
                try:
                    await self.claim_available()
                except Exception as error:
                    log.error("worker.claim.failed", error=type(error).__name__)
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self.wake.wait(), self.settings.poll_interval_seconds)
        finally:
            await self.shutdown(background)

    async def shutdown(self, background: list[asyncio.Task[None]]) -> None:
        log.info("worker.stopping", running=len(self.running))
        if self.running:
            await self.drain_running_jobs()
        await self.close(background)
        log.info("worker.stopped")

    async def drain_running_jobs(self) -> None:
        """Gives running jobs a grace period, then cancels the rest and puts them back in the queue."""
        _, pending = await asyncio.wait(set(self.running), timeout=self.settings.shutdown_grace_seconds)
        unfinished = [self.running[task] for task in pending if task in self.running]
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        async with self.pool.connection() as conn:
            for job in unfinished:
                await job_queue.release_job(conn, job, self.settings.worker_id)
                log.info("job.released", job_id=str(job.id))

    async def close(self, background: list[asyncio.Task[None]]) -> None:
        for task in background:
            task.cancel()
        await asyncio.gather(*background, return_exceptions=True)
        shutdown_posthog_logging()
        await self.http.aclose()
        await self.pool.close()


def run() -> None:
    settings = Settings()  # type: ignore[call-arg]  # values come from the environment
    configure_logging(settings.log_level)
    configure_posthog_logging(settings.posthog_api_key, settings.posthog_host)
    asyncio.run(Worker(settings).run())


if __name__ == "__main__":
    run()
