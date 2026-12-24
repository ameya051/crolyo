# Crolyo

**Live chat for websites, answered from Slack, with an AI agent that handles routine questions and hands the rest to a person.**

[Live site](https://crolyo.ameyashr.in) · [Product docs](https://crolyo.ameyashr.in/docs) · [Architecture](ARCHITECTURE.md) · [Ingestion internals](services/ingest-worker/HOW_IT_WORKS.md)

A site owner pastes one script tag, connects a Slack channel and adds their help content. From then on:

1. A visitor asks a question in the chat widget.
2. The AI agent searches the site's knowledge base and streams an answer.
3. If the visitor wants a person, the topic is risky, or the answer isn't in the docs, the conversation moves to a Slack thread with the reason and transcript.
4. The team replies in that thread, and the visitor sees it in the same chat window.

The support team never has to learn another inbox.

## At a glance

| Part | What it does | Built with |
|---|---|---|
| **Chat widget** | Embeds on any site, isolated in a Shadow DOM | Preact, TypeScript, esbuild |
| **Web app and API** | Dashboard, marketing site, widget and Slack endpoints | Next.js 16, React 19, Tailwind CSS |
| **AI agent** | Answers, searches or escalates, one bounded run per message | LangGraph, Claude via OpenRouter |
| **Ingestion worker** | Turns URLs, files and text into searchable content | Python, asyncio, Docker |
| **Data** | Storage, search, job queue, auth, realtime | Supabase (Postgres, pgvector) |
| **Infrastructure** | Worker hosting and deployment | AWS ECS Fargate, Terraform, GitHub Actions |

The widget is a 1.7 KB loader plus a 27 KB chat bundle (gzipped). The build fails if the chat bundle exceeds 100 KB.

## Architecture

```mermaid
flowchart LR
    visitor["Chat widget"]
    owner["Dashboard"]
    subgraph app["Next.js"]
        api["Widget API"]
        agent["AI agent<br/>(LangGraph)"]
        events["Slack webhook"]
    end
    db[("Supabase<br/>Postgres + pgvector")]
    rt["Supabase Realtime"]
    worker["Ingestion worker<br/>(Python, ECS Fargate)"]
    llm["Claude<br/>via OpenRouter"]
    slack["Slack thread"]

    visitor -- "message" --> api
    api --> agent
    agent <--> llm
    agent -- "hybrid search" --> db
    agent -- "live reply + progress" --> rt
    rt --> visitor
    agent -- "escalate" --> slack
    api -- "after handoff" --> slack
    slack -- "team reply" --> events
    events --> db
    events --> rt
    owner -- "add content (queued job)" --> db
    db <--> worker
```

The agent is a small graph with a fixed upper bound on work:

```
load context → human requested? → retrieve → model ─┬─ respond
                     │                       ▲  │   └─ escalate to a human
                     │                       │  └─ search again (at most twice)
                     └─ yes: escalate        └──────┘
```

## Engineering highlights

### The visitor is never left without a reply
Model calls fail, time out and stall, so every failure path leads to a person.

- A failed model call is retried once, but only before any text is shown, since visible text can't be taken back.
- The agent hands off if no reply text appears within 10 seconds or the turn passes 30.
- If the server itself dies, the widget notices and requests the handoff.
- Each visitor message claims a unique run in the database, so a repeated request can't produce two answers.
- A dev-only `AGENT_FAULT` setting simulates crashes, hangs and mid-stream errors to exercise these paths by hand.

See [`lib/agent/turn.ts`](lib/agent/turn.ts) and [`lib/agent/graph.ts`](lib/agent/graph.ts).

### Streaming that survives lost messages
Realtime broadcasts can be dropped or arrive out of order. Each update therefore carries the full reply so far and a sequence number, rather than only the new words. A lost update is repaired by the next one, and a late one is ignored. The agent's progress ("Searching for …") works the same way.

See [`lib/agent/stream.ts`](lib/agent/stream.ts), [`lib/agent/status.ts`](lib/agent/status.ts) and [`widget/stream-state.ts`](widget/stream-state.ts).

### Search that handles exact terms and paraphrases
Full-text search finds error codes and product names; vector search finds differently worded questions. One Postgres function runs both and merges them by rank, which avoids comparing two unrelated score scales. If the embedding service is down, full-text search still works.

Vector search is an exact scan within one site (up to 3,000 chunks) rather than a global approximate index.

See [`match_knowledge_chunks`](supabase/migrations/20261101000000_knowledge_base_ai_agent.sql).

### Knowledge updates with no half-finished state
Each sync builds a new version beside the live one and swaps it in with a single transaction. A failed sync leaves the old version serving.

Re-syncs are cheap: unchanged pages are skipped, and embeddings are reused by content hash, so editing a paragraph re-embeds roughly one chunk. A site outage doesn't erase its content, because a timeout is treated differently from a deleted page.

See [`pipeline.py`](services/ingest-worker/src/ingest_worker/pipeline.py) and [`plan.py`](services/ingest-worker/src/ingest_worker/plan.py).

### Postgres as the job queue
The worker wakes on `LISTEN/NOTIFY` and claims jobs with `FOR UPDATE SKIP LOCKED` and a renewable lease. If a worker crashes, its job is picked up when the lease expires. This gives retries and safe concurrency without running a separate broker, and it lets the worker use cheaper Spot capacity.

See [`db.py`](services/ingest-worker/src/ingest_worker/db.py) and [`main.py`](services/ingest-worker/src/ingest_worker/main.py).

### Security
- **Crawler:** every redirect must resolve to a public IP, so a submitted URL can't reach internal services (SSRF).
- **Slack:** webhook signatures are verified, repeated events are ignored, and bot tokens are encrypted with AES-256-GCM.
- **Widget:** requests are limited to the site's allowed domains, session tokens are stored hashed, and messages are rate-limited.
- **Data access:** row-level security is enabled on the application tables.
- **AI:** the model can only search, reply or escalate. It has no access to accounts or orders, which limits what a prompt injection could do.
- **Deployment:** CI gets AWS access through GitHub OIDC, with no long-lived keys.

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Retrieve before the first model call | Most questions need only one call | A wasted search on "hi" |
| Separate Python worker | Crawling and parsing are slow and need retries | A second service to run |
| Saving a message and generating the reply are separate requests | A failed reply never loses the message | One extra round trip |
| Conversation state in Postgres, not the agent framework | One source of truth shared with Slack and the widget | History is reloaded each turn |

## Testing

Tests cover the parts most likely to break quietly: timeouts, retries, duplicate requests, out-of-order events, handoffs, crawling, SSRF checks and version planning. The agent runs against a scripted model and in-memory dependencies, so its tests need no network or API key.

```bash
bun run test                                 # agent, handoff and widget state
cd services/ingest-worker && uv run pytest   # ingestion worker
```

The worker's database tests need Postgres with pgvector and are skipped unless `TEST_DATABASE_URL` is set. CI provides one, and also runs linting and strict type checks for the worker.

## Run it locally

You need [Bun](https://bun.sh), [uv](https://docs.astral.sh/uv/), the [Supabase CLI](https://supabase.com/docs/guides/cli), a Supabase project, a Slack app and an OpenRouter API key.

```bash
git clone https://github.com/ameya051/crolyo.git
cd crolyo
bun install
cp .env.example .env            # fill in the values; each is described in the file

supabase link --project-ref <project-ref>
supabase db push                # create the tables and functions

bun run build:widget
bun run dev                     # http://localhost:3000
```

Start the ingestion worker in a second terminal to process knowledge sources:

```bash
cd services/ingest-worker
cp .env.example .env
uv sync
uv run python -m ingest_worker.main
```

Slack needs a public HTTPS address for its redirect and event webhook, so use a tunnel such as ngrok and set `SLACK_OAUTH_BASE_URL`. Point Slack's event subscription at `/api/slack/events`.

## Where to look

```
app/                      Next.js pages, dashboard and API routes
lib/agent/                AI agent: graph, tools, prompt, streaming, tests
lib/escalation.ts         Handoff to Slack
widget/                   Embeddable chat widget
services/ingest-worker/   Python ingestion service
supabase/migrations/      Schema, security policies, search function
infra/ingest-worker/      Terraform for AWS
```

**Short on time?** Read [`lib/agent/turn.ts`](lib/agent/turn.ts) for the reliability logic, then [`plan.py`](services/ingest-worker/src/ingest_worker/plan.py) for how re-syncs avoid repeated work.

## Current limits

- **Answer quality isn't measured automatically yet.** Every run records its steps, tokens, cost and latency, and tables for evaluations exist, but nothing fills them.
- **Citations aren't shown to visitors.** The sources behind each answer are stored, but they are the model's own claim and aren't checked against the text.
- **Billing is in progress.** This branch has the database schema, not the checkout flow.
- **The agent can't look up accounts or orders.** Those questions go to a person, since answering them safely needs verified visitor identity.
