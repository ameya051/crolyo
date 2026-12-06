-- LangGraph agent: run tracing, idempotent replies, judgements and evals.
--
-- Adds:
--   * messages.in_reply_to: links an AI reply to the visitor message it
--     answers, and guarantees at most one AI reply per visitor message.
--   * agent_runs: one row per AI turn. Its unique visitor_message_id is the
--     "one turn per message" lock, and the row doubles as the trace record.
--   * agent_steps: one row per graph node, LLM call or tool call in a run.
--   * agent_judgements, eval_runs, eval_results: online judge scores and
--     offline eval results (written by later phases).
--   * A daily pg_cron job that clears trace content older than 30 days.
--     Metrics columns are kept.
--
-- All new tables have RLS enabled with no policies: only the service role
-- (server code) can read or write them.

create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type public.agent_run_status as enum ('running', 'completed', 'failed');
create type public.agent_run_outcome as enum ('answered', 'escalated', 'superseded', 'skipped');
create type public.agent_step_kind as enum ('node', 'llm', 'tool');

-- ---------------------------------------------------------------------------
-- Messages
-- ---------------------------------------------------------------------------

alter table public.messages
  add column in_reply_to uuid unique references public.messages(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Runs and steps
-- ---------------------------------------------------------------------------

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  visitor_message_id uuid not null unique references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  status public.agent_run_status not null default 'running',
  outcome public.agent_run_outcome,
  reason public.escalation_reason,
  model text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  latency_ms integer,
  ttft_ms integer,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  llm_calls integer not null default 0,
  retry_count integer not null default 0,
  search_count integer not null default 0,
  error text,
  -- content (cleared after 30 days)
  reply text,
  metadata jsonb,
  content_purged_at timestamptz
);

create index agent_runs_site_started_idx on public.agent_runs(site_id, started_at desc);
create index agent_runs_started_idx on public.agent_runs(started_at desc);
-- The daily purge only visits runs whose content is still there.
create index agent_runs_unpurged_idx on public.agent_runs(started_at) where content_purged_at is null;
create index agent_runs_conversation_idx on public.agent_runs(conversation_id);

create table public.agent_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.agent_runs(id) on delete cascade,
  kind public.agent_step_kind not null,
  name text not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_ms integer,
  input_tokens integer,
  output_tokens integer,
  error text,
  -- content (cleared after 30 days)
  input jsonb,
  output jsonb
);

create index agent_steps_run_idx on public.agent_steps(run_id, started_at);
-- The daily purge only visits steps whose content is still there.
create index agent_steps_unpurged_idx on public.agent_steps(started_at)
  where input is not null or output is not null;

-- ---------------------------------------------------------------------------
-- Online judging
-- ---------------------------------------------------------------------------

create table public.agent_judgements (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null unique references public.agent_runs(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  judge_model text not null,
  groundedness smallint not null check (groundedness between 1 and 5),
  helpfulness smallint not null check (helpfulness between 1 and 5),
  tone smallint not null check (tone between 1 and 5),
  -- content (cleared after 30 days)
  rationale text,
  created_at timestamptz not null default now()
);

create index agent_judgements_site_created_idx on public.agent_judgements(site_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Offline evals
-- ---------------------------------------------------------------------------

create table public.eval_runs (
  id uuid primary key default gen_random_uuid(),
  model text not null,
  judge_model text,
  git_sha text,
  case_count integer not null default 0,
  passed_count integer not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.eval_results (
  id uuid primary key default gen_random_uuid(),
  eval_run_id uuid not null references public.eval_runs(id) on delete cascade,
  case_id text not null,
  passed boolean not null,
  outcome text,
  reason text,
  judge_score smallint check (judge_score is null or judge_score between 1 and 5),
  latency_ms integer,
  failures jsonb not null default '[]'::jsonb,
  reply text,
  judge_rationale text,
  created_at timestamptz not null default now(),
  unique (eval_run_id, case_id)
);

-- ---------------------------------------------------------------------------
-- RLS: service role only
-- ---------------------------------------------------------------------------

alter table public.agent_runs enable row level security;
alter table public.agent_steps enable row level security;
alter table public.agent_judgements enable row level security;
alter table public.eval_runs enable row level security;
alter table public.eval_results enable row level security;

-- ---------------------------------------------------------------------------
-- Retention: clear trace content older than 30 days, keep metrics.
-- ---------------------------------------------------------------------------

create or replace function public.purge_agent_trace_content()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.agent_steps
     set input = null, output = null, error = null
   where started_at < now() - interval '30 days'
     and (input is not null or output is not null or error is not null);

  update public.agent_runs
     set reply = null, metadata = null, error = null, content_purged_at = now()
   where started_at < now() - interval '30 days'
     and content_purged_at is null;

  update public.agent_judgements
     set rationale = null
   where created_at < now() - interval '30 days'
     and rationale is not null;
$$;

revoke execute on function public.purge_agent_trace_content() from public, anon, authenticated;

select cron.schedule(
  'purge-agent-trace-content',
  '17 3 * * *',
  $$select public.purge_agent_trace_content();$$
);
