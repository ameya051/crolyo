"""Shared database plumbing. The queries live in job_queue.py and knowledge_store.py.

Connections are autocommit; multi-statement writes use explicit transactions.
"""

from typing import LiteralString

from psycopg import AsyncConnection
from psycopg.abc import Params
from psycopg.rows import DictRow, class_row

Conn = AsyncConnection[DictRow]

# When a source should next re-sync once a sync attempt ends: scheduled URL
# sources get a fresh interval, everything else is never re-synced automatically.
NEXT_SYNC_AT = """case when type = 'url' and sync_interval_hours is not null
                        then now() + make_interval(hours => sync_interval_hours) end"""


async def fetch_one[T](conn: Conn, cls: type[T], query: LiteralString, params: Params) -> T | None:
    async with conn.cursor(row_factory=class_row(cls)) as cursor:
        await cursor.execute(query, params)
        return await cursor.fetchone()


async def fetch_all[T](conn: Conn, cls: type[T], query: LiteralString, params: Params) -> list[T]:
    async with conn.cursor(row_factory=class_row(cls)) as cursor:
        await cursor.execute(query, params)
        return await cursor.fetchall()
