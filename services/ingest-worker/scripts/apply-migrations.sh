#!/usr/bin/env bash
# Apply the Supabase stubs and every repo migration to $DATABASE_URL, in order.
# Used by the worker's DB tests (locally and in CI) against plain Postgres + pgvector.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
: "${DATABASE_URL:?DATABASE_URL must be set}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$here/../tests/sql/supabase_stubs.sql"
# Without pg_cron, strip its `create extension` (the stubs provide cron.schedule).
has_pg_cron="$(psql "$DATABASE_URL" -tAc "select 1 from pg_available_extensions where name = 'pg_cron'")"
for f in "$repo"/supabase/migrations/*.sql; do
  echo "applying $(basename "$f")"
  if [ -n "$has_pg_cron" ]; then
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f"
  else
    sed -E '/^[[:space:]]*create extension (if not exists )?pg_cron[[:space:]]*;/d' "$f" |
      psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f -
  fi
done
