"""Database rules for shared Slack workspaces and the per-user site limit.

They live here because this is the suite that applies the repo's migrations.
See test_db.py for how to set TEST_DATABASE_URL.
"""

import asyncio
import os
import uuid
from typing import Any

import psycopg
import pytest
from psycopg import AsyncConnection
from psycopg.rows import dict_row

from ingest_worker import db

from .test_db import conn, database_url  # noqa: F401

pytestmark = pytest.mark.skipif(
    not os.environ.get("TEST_DATABASE_URL"), reason="TEST_DATABASE_URL is not set"
)


async def one(conn: db.Conn, query: str, *params: Any) -> dict[str, Any]:  # noqa: F811
    row = await (await conn.execute(query, params)).fetchone()  # type: ignore[arg-type]
    assert row is not None
    return dict(row)


async def make_user(conn: db.Conn) -> tuple[uuid.UUID, uuid.UUID]:  # noqa: F811
    """Returns (public.users id, auth id)."""
    auth_id = uuid.uuid4()
    await conn.execute(
        "insert into auth.users (id, email) values (%s, %s)", (auth_id, f"{auth_id}@example.com")
    )
    user = await one(conn, "select id from public.users where auth_user_id = %s", auth_id)
    return user["id"], auth_id


async def make_site(conn: db.Conn, user_id: uuid.UUID) -> uuid.UUID:  # noqa: F811
    site = await one(
        conn, "insert into public.sites (user_id, name) values (%s, 'Acme') returning id", user_id
    )
    return uuid.UUID(str(site["id"]))


async def make_connection(conn: db.Conn, user_id: uuid.UUID, workspace: str = "T1") -> uuid.UUID:  # noqa: F811
    row = await one(
        conn,
        "insert into public.slack_connections (user_id, workspace_id, workspace_name, bot_token) "
        "values (%s, %s, 'Acme HQ', 'token') returning id",
        user_id,
        workspace,
    )
    return uuid.UUID(str(row["id"]))


async def test_site_limit(conn: db.Conn) -> None:  # noqa: F811
    user_id, _ = await make_user(conn)
    for _ in range(10):
        await make_site(conn, user_id)
    with pytest.raises(psycopg.errors.RaiseException, match="site_limit_reached"):
        await make_site(conn, user_id)

    other_user, _ = await make_user(conn)
    await make_site(conn, other_user)


async def test_site_limit_holds_for_concurrent_inserts(conn: db.Conn, database_url: str) -> None:  # noqa: F811
    user_id, _ = await make_user(conn)
    for _ in range(9):
        await make_site(conn, user_id)

    async with (
        await AsyncConnection.connect(database_url, row_factory=dict_row) as first,
        await AsyncConnection.connect(database_url, row_factory=dict_row) as second,
    ):
        await make_site(first, user_id)
        blocked = asyncio.create_task(make_site(second, user_id))
        await asyncio.sleep(0.3)
        assert not blocked.done()
        await first.commit()
        with pytest.raises(psycopg.errors.RaiseException, match="site_limit_reached"):
            await blocked


async def test_site_cannot_use_another_users_connection(conn: db.Conn) -> None:  # noqa: F811
    owner, _ = await make_user(conn)
    stranger, _ = await make_user(conn)
    connection_id = await make_connection(conn, owner)
    site_id = await make_site(conn, stranger)
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        await conn.execute(
            "update public.sites set slack_connection_id = %s where id = %s", (connection_id, site_id)
        )


async def test_deleting_a_connection_clears_sites_and_threads(conn: db.Conn) -> None:  # noqa: F811
    user_id, _ = await make_user(conn)
    connection_id = await make_connection(conn, user_id)
    site_id = await make_site(conn, user_id)
    await conn.execute(
        "update public.sites set slack_connection_id = %s, slack_channel_id = 'C1', "
        "slack_workspace_id = 'T1', slack_bot_token = 'token' where id = %s",
        (connection_id, site_id),
    )
    await conn.execute(
        "insert into public.conversations "
        "(site_id, session_token_hash, slack_connection_id, slack_channel_id, slack_thread_ts) "
        "values (%s, %s, %s, 'C1', '1.1')",
        (site_id, uuid.uuid4().hex, connection_id),
    )

    await conn.execute("delete from public.slack_connections where id = %s", (connection_id,))

    site = await one(
        conn,
        "select slack_connection_id, slack_channel_id, slack_workspace_id, slack_bot_token "
        "from public.sites where id = %s",
        site_id,
    )
    assert set(site.values()) == {None}
    thread = await one(
        conn,
        "select slack_connection_id, slack_channel_id, slack_thread_ts "
        "from public.conversations where site_id = %s",
        site_id,
    )
    assert set(thread.values()) == {None}


async def test_backfill_merges_duplicates_and_can_be_rerun(conn: db.Conn) -> None:  # noqa: F811
    user_id, _ = await make_user(conn)
    sites = [await make_site(conn, user_id) for _ in range(2)]
    # Rows from before the migration, which the sync trigger never saw.
    await conn.execute("alter table public.sites disable trigger sites_sync_legacy_slack")
    for index, site_id in enumerate(sites):
        await conn.execute(
            "update public.sites set slack_workspace_id = 'T1', slack_workspace_name = 'Acme HQ', "
            "slack_bot_token = %s, slack_channel_id = %s, updated_at = now() + make_interval(hours => %s) "
            "where id = %s",
            (f"token-{index}", f"C{index}", index, site_id),
        )
    await conn.execute("alter table public.sites enable trigger sites_sync_legacy_slack")
    await conn.execute(
        "insert into public.conversations (site_id, session_token_hash, slack_thread_ts) "
        "values (%s, %s, '1.1')",
        (sites[0], uuid.uuid4().hex),
    )

    for _ in range(2):
        await conn.execute("select public.backfill_slack_connections()")
        rows = await (
            await conn.execute(
                "select id, bot_token from public.slack_connections where user_id = %s", (user_id,)
            )
        ).fetchall()
        assert [row["bot_token"] for row in rows] == ["token-1"]
        linked = await one(
            conn,
            "select count(*) as n from public.sites where user_id = %s and slack_connection_id = %s",
            user_id,
            rows[0]["id"],
        )
        assert linked["n"] == 2
        thread = await one(
            conn,
            "select slack_connection_id, slack_channel_id from public.conversations where site_id = %s",
            sites[0],
        )
        assert thread == {"slack_connection_id": rows[0]["id"], "slack_channel_id": "C0"}


async def legacy_connect(conn: db.Conn, site_id: uuid.UUID, workspace: str, token: str) -> None:  # noqa: F811
    """What the previous release writes when a site is connected to a new workspace."""
    await conn.execute(
        "update public.sites set slack_workspace_id = %s, slack_workspace_name = %s, "
        "slack_bot_token = %s, slack_channel_id = null, slack_channel_name = null where id = %s",
        (workspace, workspace, token, site_id),
    )


async def site_connection(conn: db.Conn, site_id: uuid.UUID) -> dict[str, Any]:  # noqa: F811
    return await one(
        conn,
        "select c.workspace_id, c.bot_token from public.sites s "
        "left join public.slack_connections c on c.id = s.slack_connection_id where s.id = %s",
        site_id,
    )


async def test_previous_release_writes_are_mirrored(conn: db.Conn) -> None:  # noqa: F811
    user_id, _ = await make_user(conn)
    site_id = await make_site(conn, user_id)

    await legacy_connect(conn, site_id, "TA", "a1")
    assert await site_connection(conn, site_id) == {"workspace_id": "TA", "bot_token": "a1"}

    # A thread started in A stays in A after the site moves to B.
    await conn.execute("update public.sites set slack_channel_id = 'CA' where id = %s", (site_id,))
    conversation = await one(
        conn,
        "insert into public.conversations (site_id, session_token_hash) values (%s, %s) returning id",
        site_id,
        uuid.uuid4().hex,
    )
    await conn.execute(
        "update public.conversations set slack_thread_ts = '1.1' where id = %s", (conversation["id"],)
    )
    await legacy_connect(conn, site_id, "TB", "b1")
    await conn.execute("update public.sites set slack_channel_id = 'CB' where id = %s", (site_id,))
    await conn.execute("select public.backfill_slack_connections()")
    assert await site_connection(conn, site_id) == {"workspace_id": "TB", "bot_token": "b1"}
    thread = await one(
        conn,
        "select c.workspace_id, v.slack_channel_id from public.conversations v "
        "join public.slack_connections c on c.id = v.slack_connection_id where v.id = %s",
        conversation["id"],
    )
    assert thread == {"workspace_id": "TA", "slack_channel_id": "CA"}

    # Reconnecting the same workspace replaces the token.
    await legacy_connect(conn, site_id, "TB", "b2")
    assert await site_connection(conn, site_id) == {"workspace_id": "TB", "bot_token": "b2"}

    # Disconnecting.
    await conn.execute(
        "update public.sites set slack_workspace_id = null, slack_workspace_name = null, "
        "slack_bot_token = null, slack_channel_id = null, slack_channel_name = null where id = %s",
        (site_id,),
    )
    await conn.execute("select public.backfill_slack_connections()")
    assert await site_connection(conn, site_id) == {"workspace_id": None, "bot_token": None}


async def test_new_release_link_survives_stale_legacy_columns(conn: db.Conn) -> None:  # noqa: F811
    user_id, _ = await make_user(conn)
    site_id = await make_site(conn, user_id)
    await legacy_connect(conn, site_id, "TA", "a1")
    connection_id = await make_connection(conn, user_id, "TB")
    await conn.execute(
        "update public.sites set slack_connection_id = %s, slack_channel_id = 'CB' where id = %s",
        (connection_id, site_id),
    )
    await conn.execute("update public.sites set name = 'Renamed' where id = %s", (site_id,))
    await conn.execute("select public.backfill_slack_connections()")
    assert (await site_connection(conn, site_id))["workspace_id"] == "TB"


async def test_owner_can_list_workspaces_but_not_read_tokens(conn: db.Conn) -> None:  # noqa: F811
    owner, owner_auth = await make_user(conn)
    stranger, _ = await make_user(conn)
    mine = await make_connection(conn, owner)
    await make_connection(conn, stranger)

    async with conn.transaction():
        # Supabase grants these by default; the plain test database doesn't.
        await conn.execute("grant usage on schema public, auth to authenticated")
        await conn.execute("grant select on public.users to authenticated")
        await conn.execute("select set_config('request.jwt.claim.sub', %s, true)", (str(owner_auth),))
        await conn.execute("set local role authenticated")
        rows = await (
            await conn.execute("select id, workspace_name from public.slack_connections")
        ).fetchall()
        assert [row["id"] for row in rows] == [mine]
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            async with conn.transaction():
                await conn.execute("select bot_token from public.slack_connections")
