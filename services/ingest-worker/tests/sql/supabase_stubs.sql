-- Minimal stand-ins for objects Supabase provides, so the repo's migrations
-- can be applied to a plain Postgres (with pgvector) in tests and CI.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists storage;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb default '{}'::jsonb
);

create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);

-- pg_cron isn't in the pgvector image (and needs shared_preload_libraries).
-- When it's missing, apply-migrations.sh drops the migrations'
-- `create extension pg_cron` and this no-op stands in for cron.schedule.
do $$ begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create schema if not exists cron;
    create or replace function cron.schedule(job_name text, schedule text, command text)
      returns bigint language sql as 'select 0::bigint';
  end if;
end $$;
