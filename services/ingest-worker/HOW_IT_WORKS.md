# How the ingest worker works

A long-running Python process that turns knowledge sources (URLs, uploaded
files, pasted text) into embedded chunks. Next.js enqueues jobs in Postgres;
the worker claims them, builds a new version of the source next to the live
one, and swaps it in atomically.

## 1. End to end

```
 Next.js                                Postgres (Supabase)                       Worker (ECS Fargate)
 ───────                                ───────────────────                       ────────────────────
 app/actions/knowledge.ts ──┐
 app/api/knowledge/hooks/   ├─ rpc ──▶ enqueue_knowledge_job() ──pg_notify──▶  listener  ─┐
   [sourceId]/route.ts ─────┘            │                                                ├─▶ wake ─▶ claim_available()
                                         ▼                                    poll 5s ────┘              │
 run_scheduler() every 60s ───────▶ knowledge_jobs ◀── claim_job()  (SKIP LOCKED, 5-min lease) ─────────┘
   (enqueue_due_syncs)                   │                                                               │
                                         │                                              run_job() ×3 concurrent
                                         │                                                   │  renew_lease_until_done() renews every 60s
                                         │                                                   ▼
                                         │                                        pipeline.sync_source()
                                         │                                                   │
                       knowledge_pages ◀─┴── write_and_activate()
                       knowledge_chunks       (insert N+1, make it live, delete the old version)
```

## 2. Where the logic lives

| File | What it holds |
|---|---|
| `src/ingest_worker/pipeline.py` | **Start here.** `sync_source()` runs one whole sync |
| `src/ingest_worker/models.py` | The data types passed between the modules: `Job`, `Source`, `PageOutcome`, `Page`, `Chunk`, `VersionPlan` |
| `src/ingest_worker/plan.py` | **The core logic.** `plan_version()` decides, for each page, whether to reuse, re-chunk, drop or mark stale. `PlanBuilder` has one method per case. No I/O |
| `src/ingest_worker/main.py` | The `Worker` class: LISTEN/NOTIFY, polling, a concurrency limit, lease renewal, draining on SIGTERM |
| `src/ingest_worker/job_queue.py` | SQL for jobs: claiming, leases, retry and backoff, scheduled re-syncs |
| `src/ingest_worker/knowledge_store.py` | SQL for content: loading the live version, writing and activating the new one, detecting conflicts |
| `src/ingest_worker/db.py` | The connection type and query helpers the two SQL modules share |
| `src/ingest_worker/crawl.py` | Same-site BFS crawl. Maps HTTP results to `ok / not_modified / gone / transient` |
| `src/ingest_worker/safe_fetch.py` | SSRF-safe GET that checks every redirect against public IPs |
| `src/ingest_worker/extract_html.py` / `extract_file.py` | Converts HTML (trafilatura), PDF, DOCX and TXT/MD to Markdown |
| `src/ingest_worker/chunk.py` | Splits on headings, keeps chunks to about 400 tokens with 15% overlap, and computes a SHA-256 of the normalized content |
| `src/ingest_worker/embed.py` | Calls OpenRouter embeddings in batches of 64, with retries and a dimension check |
| `src/ingest_worker/storage.py` | Downloads and deletes uploaded files in Supabase Storage |
| `src/ingest_worker/errors.py` | `PermanentSyncError` / `TransientSyncError`; `user_message` is what the dashboard shows |
| `src/ingest_worker/reembed.py` | CLI that enqueues a `reembed` job for every source after `EMBEDDING_MODEL` changes |
| `supabase/migrations/20261101000000_knowledge_base_ai_agent.sql` | `enqueue_knowledge_job`, `match_knowledge_chunks` (hybrid retrieval) |

### How the files connect

An arrow means "imports and calls". `main.py` also builds the `Embedder`,
`Storage` and HTTP client and hands them to `pipeline.py` as
`SyncDependencies`.

```
 main.py                                                    reembed.py
 worker loop, leases, retries                       CLI: queue reembed jobs
     │                        │                                 │
     │ sync_source()          │ claim / renew / complete / fail │
     │                        ▼                                 │
     │                     job_queue.py ◀───────────────────────┘
     ▼                     SQL for jobs
 pipeline.py
     │
     ├──▶ knowledge_store.py                      SQL for sources, pages, chunks
     │
     ├──▶ crawl.py ──────────▶ safe_fetch.py      BFS crawl over an SSRF-safe GET
     │      ├────────────────▶ extract_html.py    HTML → Markdown + links
     │      └────┐ guess_text
     │           ▼
     ├──▶ extract_file.py ────┐                   PDF / DOCX / TXT → Markdown
     │                        │ clean_text
     ├──▶ plan.py ────────────┤                   reuse / re-chunk / drop / mark stale
     │                        ▼
     │                     chunk.py               split, hash, embedding_input
     ├──▶ embed.py                                OpenRouter embeddings
     └──▶ storage.py                              download uploaded files
```

Not drawn, to keep it readable:

- `models.py`, `config.py`, `errors.py`, `logging_setup.py` and `enums.py` are
  shared modules that most others import.
- `db.py` holds the helpers `job_queue.py` and `knowledge_store.py` share.
- `pipeline.py` also calls `chunk.clean_text` directly for pasted-text sources.
- `healthcheck.py` imports nothing from the package. Docker's `HEALTHCHECK`
  runs it, and it only checks the heartbeat file `main.py` keeps touching.

## 3. Data model

All tables are in `supabase/migrations/20261101000000_knowledge_base_ai_agent.sql`.

```
sites
  │ 1
  │
  │ n
knowledge_sources ───────────────────────────────┐ 1
  id, site_id, type (url|file|text), title        │
  url, crawl, sync_interval_hours, next_sync_at   │
  storage_path, file_name, replaced_storage_path  │
  text_content                                    │
  status (pending|processing|ready|failed), error │
  active_version  ◀── the only version retrieval reads
  page_count, chunk_count, last_synced_at         │
  │ 1                    │ 1                       │ 1
  │                      │                         │
  │ n                    │ n                       │ n
knowledge_pages        knowledge_chunks          knowledge_jobs
  (source_id,            source_id, site_id,       source_id, kind (sync|reembed)
   version, url) UQ      version, page_url         status (queued|running|done|failed)
  title                  title, content            attempts, run_after
  etag, last_modified    chunk_index               locked_by, locked_until   ← the lease
  content_hash           content_hash              rerun_requested, error
  links[]                embedding vector(1024)
  last_status            embedding_model           UQ(source_id) WHERE status
  stale_since            fts (generated)              IN ('queued','running')
                           │ 1
                           │
                           │ n (twice: chunk_id, other_chunk_id)
                         knowledge_conflicts
                           site_id, similarity, UQ(chunk_id, other_chunk_id)
```

### Points that aren't obvious from the columns

- **Versions are a column, not a table.** Pages and chunks for version N (live)
  and N+1 (being built) sit in the same tables. Every reader joins on
  `c.version = s.active_version`. `write_and_activate()` changes that
  number and deletes every other version's rows, all in the transaction that
  inserted N+1. `mark_processing()` deletes rows with `version > active_version`
  that an earlier failed attempt left behind.
- **Pages and chunks have no foreign key between them.** They're related by
  `(source_id, version)` plus `chunk.page_url = page.url`. For file and text
  sources `page_url` is NULL (the page key is `file:<name>` or `text`), which is
  why `load_previous_pages` joins on `p.url = coalesce(c.page_url, p.url)`.
- **`knowledge_chunks.site_id` is copied from the source** so that retrieval,
  the 3,000-chunk-per-site limit and conflict detection can filter by site
  without joining through sources.
- **`content_hash`** (SHA-256 of the normalized title and content) is the key
  for reusing embeddings (`load_embedding_cache`) and for deduplicating search
  results across sources (`match_knowledge_chunks`).
- **`embedding_model` is stored on each row** so vectors from different models
  are never compared, and `reembed.py` can find chunks with stale vectors.
  `embedding` is nullable: a chunk without one is still found by full-text
  search through `fts`.
- **There's no vector index.** Search is an exact scan of one site's active
  chunks (3,000 at most). The migration has a comment explaining why a global
  HNSW index was left out.
- **`knowledge_pages.links`** stores the links found on each page, so a crawl
  can still follow links from a page that returned 304 or timed out.
- **One live job per source.** The partial unique index on
  `knowledge_jobs(source_id) WHERE status IN ('queued','running')` is what
  `enqueue_knowledge_job()` relies on to merge repeated requests into one job.
  Finished jobs stay in the table as history.
- **Access.** RLS lets site owners read their own knowledge rows. All writes
  come from server code or the worker using the service role, and the two
  RPCs are granted only to `service_role`. Uploaded files are stored in the
  private `knowledge-files` Storage bucket.

## 4. One sync: `pipeline.sync_source()`

```
load_source ──(source deleted?)──▶ skip, job marked done
   │
mark_processing          status='processing'; deletes leftover rows with version > active
   │                     (from an earlier attempt that never activated)
load_previous_pages      live version N: pages with etag/last-modified/hash/links, plus their chunks
   │
_fetch_pages ─────┬─ URL  → crawl()       sends If-None-Match / If-Modified-Since
                  ├─ FILE → storage.download → extract_file (in a thread)
                  └─ TEXT → clean_text
   │                     every path returns list[PageOutcome]
load_embedding_cache     {content_hash: vector} for this source + current model
   │
plan_version()           pure function, see §5
   │
_ensure_safe_to_activate()
       ── over 50% of pages transient ─▶ TransientSyncError (N keeps serving, retried later)
       ── 0 chunks                     ─▶ PermanentSyncError
       ── site over 3000 chunks        ─▶ PermanentSyncError
   │
embed only plan.missing_embeddings
   │   (if embedding fails on the FINAL attempt: activate anyway with no vectors,
   │    so full-text search still works and the next sync fills them in)
write_and_activate       one transaction: insert pages + chunks at N+1, set active_version, delete the old version
   │
detect_conflicts         near-duplicate chunks (cosine ≥ 0.92) in other sources get recorded in knowledge_conflicts
   │
delete replaced file from Storage (best effort)
```

## 5. Per-page rules in `plan_version()`

Most of the "cheap re-sync" behaviour comes from this table:

```
outcome.kind      previous copy?     result
──────────────    ──────────────     ──────────────────────────────────────────
ok                same page hash     carry old chunks over       (reused_pages++)
ok                different/none     re-chunk                    (changed_pages++)
not_modified 304  yes                carry over, refresh etag
not_modified 304  no                 drop  (crawl.py reports this as "transient")
transient         yes                carry over, stale_since = now
transient         no                 drop
gone (404/410)    —                  drop
```

For each chunk, `_current_embedding()` keeps the existing embedding only if it came
from the current model. Otherwise it looks the chunk's hash up in the
embedding cache. Editing one paragraph therefore re-embeds about one chunk.
Changing `EMBEDDING_MODEL` makes every chunk come up as missing, which is how
`reembed.py` works: it just enqueues a normal sync for each affected source.

### How `crawl.py` classifies HTTP results

```
timeout / transport error, 408, 425, 429, 5xx  → transient
404, 410                                       → gone
other 4xx on the start URL (first sync)        → PermanentSyncError ("make sure the page is public")
other 4xx elsewhere, non-200 2xx/3xx           → gone
304                                            → not_modified (or transient with no previous copy)
200 HTML / text/plain                          → ok
200 other content type on the start URL        → PermanentSyncError ("upload documents as files")
SSRF-blocked / over 3 MB on the start URL      → PermanentSyncError (elsewhere: gone)
```

When crawling, links are followed even through unchanged or unreachable pages,
using the links stored with the previous copy.

## 6. Job lifecycle (`job_queue.py` + SQL)

```
         enqueue_knowledge_job()
   ┌────────────────────────────────────┐
   │ running exists → rerun_requested=t │
   │ queued exists  → run_after = now   │  (at most one live job per source:
   │ none           → insert            │   a partial unique index enforces it)
   └────────────────┬───────────────────┘
                    ▼
               ┌─ queued ◀──────────────────────────────────────┐
  claim_job    │    │                                           │ fail_job, retryable and attempts < 3:
  attempts+1   │    ▼                                           │   backoff 1m → 5m → 30m
               │  running ── lease expired ──▶ another worker   │ complete_job with rerun_requested:
               │    │                          reclaims it      │   attempts=0, NOTIFY
               │    │                          (no attempts left: scheduler's fail_exhausted_jobs fails it)
               │    ├── success ─────────────▶ done             │ SIGTERM release_job:
               │    ├── SyncError / crash ──────────────────────┤   attempts-1 (attempt not counted)
               │    └── permanent / out of attempts ─▶ failed (source.status = 'failed')
```

Every error message comes from a `SyncError` subclass (`errors.py`), and
`user_message` is what the dashboard shows. A `PermanentSyncError` is never
retried. Any other unexpected exception is treated as retryable and shown with
a generic message.

## 7. Retrieval (read side, for context)

`match_knowledge_chunks()` only searches chunks whose `version` equals the
source's `active_version`, which is why the version swap is atomic from the
agent's point of view:

```
active chunks of site ─┬─ full-text (OR of query terms), top 20 ─┐
                       └─ cosine vs query embedding, top 20 ─────┴─▶ reciprocal rank fusion (k=60)
                                                                       ─▶ dedupe by content_hash
                                                                       ─▶ top N
```

Vector search only compares embeddings made with the same model as the query,
so during a model change, sources that haven't been re-embedded yet are still
found through full-text search.

## 8. Testing notes

- **Use the session pooler.** `DATABASE_URL` has to point at Supabase's
  session pooler (port 5432) or a direct connection, because the transaction
  pooler drops `LISTEN`. If you get this wrong, the worker still works through
  the 5-second poll, but jobs start a few seconds late.
- **You can start without an embeddings key.** Without `OPENROUTER_API_KEY`,
  `Embedder.enabled` is false: chunks are stored with no vectors, only
  full-text retrieval works, and conflict detection is skipped. That lets you
  test fetch, chunk and activate before adding embeddings.
- **Cheapest manual test:** create a text source in the dashboard and run
  `uv run python -m ingest_worker.main`. Then look at `knowledge_jobs.status`,
  and at `knowledge_sources.active_version`, `chunk_count` and `error`.
- **Then a URL source with crawling on.** Run it twice. The second run's
  `sync.activated` log line should show `reused_pages` > 0 and `embedded=0`.
- **Automated tests**, run from `services/ingest-worker`:
  - `uv run pytest` covers chunking, planning, extraction, SSRF and crawling.
  - The DB tests also need `TEST_DATABASE_URL` pointing at Postgres 15+ with
    pgvector. They apply all migrations on top of auth/storage stubs.
- **SSRF checks block local test sites.** `safe_fetch` rejects localhost,
  private IPs and ports outside 80/443/8080/8443, so you can't point a URL
  source at a local dev server. Use a public page.

## 9. Known gaps

- **Lease renewal can die quietly.** In `main.py`, an exception inside
  `renew_lease_until_done()` (for example a DB blip) isn't caught. The renewal task dies
  while the sync keeps running. If that sync takes more than 5 minutes, another
  worker can claim the same job and build version N+1 at the same time.
  `complete_job` and `fail_job` only update rows the worker still holds, but
  `write_and_activate` doesn't check the lease. This is unlikely with the
  20-page crawl cap, but a try/except around the renewal would close it.
