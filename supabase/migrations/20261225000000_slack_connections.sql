-- Slack workspaces become their own table, so one user's sites can share one.
--
-- Adds:
--   * slack_connections: one row per user and workspace, holding the bot token.
--   * sites.slack_connection_id: which workspace a site posts to. The channel
--     stays on the site.
--   * conversations.slack_connection_id / slack_channel_id: where the thread was
--     created, so open threads survive a site changing channel or workspace.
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

-- Safe to rerun. Run it once more right after the new release is live, to pick up
-- anything the previous release wrote in between.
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
