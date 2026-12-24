-- Slack workspaces become their own table, so one user's sites can share one.
--
-- Adds:
--   * slack_connections: one row per user and workspace, holding the bot token.
--   * sites.slack_connection_id: which workspace a site posts to. The channel
--     stays on the site.
--   * conversations.slack_connection_id / slack_channel_id: where the thread was
--     created, so open threads survive a site changing channel or workspace.
--   * Locking so an uninstall can't cut off a workspace someone is connecting.
--   * A limit of 10 sites per user.
--
-- The old sites.slack_workspace_id, slack_workspace_name and slack_bot_token
-- columns stay for now so the previous release keeps working until it is replaced.

create table public.slack_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  workspace_id text not null,
  workspace_name text not null,
  bot_token text not null, -- AES-256-GCM, see lib/encryption.ts
  -- Set while the Slack app is being uninstalled; blocks new connections to the workspace.
  removing_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, workspace_id),
  -- Target of the composite foreign key on sites.
  unique (id, user_id)
);

create index slack_connections_workspace_idx on public.slack_connections(workspace_id);

alter table public.slack_connections enable row level security;

create policy "slack_connections_select_own" on public.slack_connections
  for select to authenticated
  using (user_id in (select id from public.users where auth_user_id = (select auth.uid())));

-- Owners can list their workspaces but never read the token; only the service role writes.
revoke all on public.slack_connections from anon, authenticated;
grant select (id, user_id, workspace_id, workspace_name, created_at, updated_at)
  on public.slack_connections to authenticated;
grant select, insert, update, delete on public.slack_connections to service_role;

-- The browser updates sites directly, so the foreign key includes user_id: a site
-- can only ever point at a connection its own user made.
alter table public.sites
  add column slack_connection_id uuid,
  add constraint sites_slack_connection_fkey
    foreign key (slack_connection_id, user_id)
    references public.slack_connections (id, user_id)
    on delete set null (slack_connection_id);

create index sites_slack_connection_idx on public.sites(slack_connection_id);

-- A conversation has a usable thread only while slack_connection_id is set.
alter table public.conversations
  add column slack_connection_id uuid
    constraint conversations_slack_connection_fkey
    references public.slack_connections(id) on delete set null,
  add column slack_channel_id text;

create unique index conversations_slack_thread_key
  on public.conversations(slack_connection_id, slack_channel_id, slack_thread_ts)
  where slack_connection_id is not null;

create index conversations_thread_channel_idx
  on public.conversations(slack_thread_ts, slack_channel_id)
  where slack_thread_ts is not null;

-- ---------------------------------------------------------------------------
-- Removing a workspace
-- ---------------------------------------------------------------------------

-- The foreign keys only null the connection. Channels and threads mean nothing
-- without it, and stale legacy columns would be picked up by the backfill below.
create function public.clear_slack_connection_references()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sites
  set slack_connection_id = null,
      slack_channel_id = null,
      slack_channel_name = null,
      slack_workspace_id = null,
      slack_workspace_name = null,
      slack_bot_token = null
  where slack_connection_id = old.id;

  update public.conversations
  set slack_connection_id = null,
      slack_channel_id = null,
      slack_thread_ts = null
  where slack_connection_id = old.id;

  return old;
end;
$$;

revoke all on function public.clear_slack_connection_references() from public, anon, authenticated;

create trigger slack_connections_clear_references
  before delete on public.slack_connections
  for each row execute function public.clear_slack_connection_references();

-- Slack installs the app once per workspace, so only the last account to leave may
-- uninstall it. The uninstall is an HTTP call, which can't hold a transaction open, so
-- removing_until marks the workspace instead. It expires in case the caller dies.
--
-- Returns:
--   removed   - other accounts use the workspace; this connection is already deleted
--   uninstall - this was the last one; uninstall the app, then delete the connection
--   busy      - another request is already uninstalling it
--   missing   - no such connection
create function public.begin_slack_connection_removal(p_connection_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_workspace_id text;
  v_removing_until timestamptz;
begin
  select workspace_id into v_workspace_id
  from public.slack_connections where id = p_connection_id;
  if not found then
    return 'missing';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('slack_workspace:' || v_workspace_id, 0));

  -- Read again: it may have changed while waiting for the lock.
  select removing_until into v_removing_until
  from public.slack_connections where id = p_connection_id;
  if not found then
    return 'missing';
  end if;
  if v_removing_until > clock_timestamp() then
    return 'busy';
  end if;

  if exists (
    select 1 from public.slack_connections
    where workspace_id = v_workspace_id and id <> p_connection_id
  ) then
    delete from public.slack_connections where id = p_connection_id;
    return 'removed';
  end if;

  -- Must outlast the timeout in uninstallSlackApp (lib/api/slackApi.ts).
  update public.slack_connections
  set removing_until = clock_timestamp() + interval '60 seconds'
  where id = p_connection_id;
  return 'uninstall';
end;
$$;

revoke all on function public.begin_slack_connection_removal(uuid) from public, anon, authenticated;
grant execute on function public.begin_slack_connection_removal(uuid) to service_role;

-- Also fires for the upsert that refreshes an existing connection.
create function public.block_connection_during_removal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('slack_workspace:' || new.workspace_id, 0));

  if exists (
    select 1 from public.slack_connections
    where workspace_id = new.workspace_id and removing_until > clock_timestamp()
  ) then
    raise exception 'slack_workspace_removing';
  end if;

  return new;
end;
$$;

revoke all on function public.block_connection_during_removal() from public, anon, authenticated;

create trigger slack_connections_block_during_removal
  before insert on public.slack_connections
  for each row execute function public.block_connection_during_removal();

-- ---------------------------------------------------------------------------
-- Site limit
-- ---------------------------------------------------------------------------

-- Keep the limit in step with MAX_SITES_PER_USER in lib/validations/site.ts.
create function public.enforce_site_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Serialize inserts per user, or two at once could both count 9.
  perform pg_advisory_xact_lock(hashtextextended('site_limit:' || new.user_id::text, 0));

  if (select count(*) from public.sites where user_id = new.user_id) >= 10 then
    raise exception 'site_limit_reached';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_site_limit() from public, anon, authenticated;

create trigger sites_enforce_limit
  before insert on public.sites
  for each row execute function public.enforce_site_limit();

-- ---------------------------------------------------------------------------
-- Backfill
-- ---------------------------------------------------------------------------

-- The previous release keeps running for a while after this migration and only knows
-- the legacy columns. These two triggers copy what it writes as it happens. Comparing
-- the columns later wouldn't work: the new release leaves the legacy ones stale when it
-- moves a site, so they can't tell which release wrote last.
-- Drop both triggers together with the legacy columns.

-- Connecting, switching, reconnecting (new token) or disconnecting a site.
create function public.sync_legacy_slack_site()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.slack_workspace_id is null or new.slack_bot_token is null then
    new.slack_connection_id := null;
    return new;
  end if;

  insert into public.slack_connections (user_id, workspace_id, workspace_name, bot_token)
  values (
    new.user_id,
    new.slack_workspace_id,
    coalesce(new.slack_workspace_name, new.slack_workspace_id),
    new.slack_bot_token
  )
  on conflict (user_id, workspace_id) do update
  set workspace_name = excluded.workspace_name,
      bot_token = excluded.bot_token,
      updated_at = now()
  returning id into new.slack_connection_id;

  return new;
end;
$$;

revoke all on function public.sync_legacy_slack_site() from public, anon, authenticated;

create trigger sites_sync_legacy_slack
  before update of slack_workspace_id, slack_bot_token on public.sites
  for each row
  when (
    old.slack_workspace_id is distinct from new.slack_workspace_id
    or old.slack_bot_token is distinct from new.slack_bot_token
  )
  execute function public.sync_legacy_slack_site();

-- A new thread: record where it is now, before the site can move elsewhere.
create function public.sync_legacy_slack_thread()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  select s.slack_connection_id, s.slack_channel_id
  into new.slack_connection_id, new.slack_channel_id
  from public.sites s
  where s.id = new.site_id
    and s.slack_connection_id is not null
    and s.slack_channel_id is not null;
  return new;
end;
$$;

revoke all on function public.sync_legacy_slack_thread() from public, anon, authenticated;

create trigger conversations_sync_legacy_slack
  before update of slack_thread_ts on public.conversations
  for each row
  when (new.slack_thread_ts is not null and new.slack_connection_id is null)
  execute function public.sync_legacy_slack_thread();

-- Copies what existed before the triggers above. Safe to rerun, but one run is enough.
create function public.backfill_slack_connections()
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.slack_connections (user_id, workspace_id, workspace_name, bot_token)
  select distinct on (user_id, slack_workspace_id)
    user_id, slack_workspace_id, coalesce(slack_workspace_name, slack_workspace_id), slack_bot_token
  from public.sites
  where slack_connection_id is null
    and slack_workspace_id is not null
    and slack_bot_token is not null
  order by user_id, slack_workspace_id, updated_at desc
  on conflict (user_id, workspace_id) do nothing;

  update public.sites s
  set slack_connection_id = c.id
  from public.slack_connections c
  where s.slack_connection_id is null
    and s.slack_bot_token is not null
    and c.user_id = s.user_id
    and c.workspace_id = s.slack_workspace_id;

  update public.conversations v
  set slack_connection_id = s.slack_connection_id,
      slack_channel_id = s.slack_channel_id
  from public.sites s
  where v.site_id = s.id
    and v.slack_thread_ts is not null
    and v.slack_connection_id is null
    and s.slack_connection_id is not null
    and s.slack_channel_id is not null;
end;
$$;

revoke all on function public.backfill_slack_connections() from public, anon, authenticated;
grant execute on function public.backfill_slack_connections() to service_role;

select public.backfill_slack_connections();
