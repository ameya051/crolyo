# Crolyo Architecture
Slack-native website chat with an AI agent. For a shorter overview, see the [README](README.md).

## 1. Product Vision & Goals
A lightweight, embeddable website chat widget that routes visitor conversations directly into Slack. An optional AI agent answers routine questions first and hands the rest to the team. It enables two-way, real-time messaging between website visitors and support teams (who remain entirely within Slack), removing the need for a separate customer support dashboard.

**Key Technical Goals:**
- **Widget Performance**: Under 100KB gzipped, enforced by the widget build.
- **Real-time Sync**: Instant message delivery between the browser and Slack.
- **Simplicity**: Self-serve Slack OAuth installation flow for site owners.

---

## 2. Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| **Dashboard & API** | Next.js (App Router) | Admin dashboard UI and backend API Routes |
| **Embeddable Widget** | Vanilla TypeScript loader, Preact chat | Lightweight `<script>` tag embed; the chat bundle is kept under 100KB gzipped |
| **Database** | Supabase (PostgreSQL, pgvector) | Sites, conversations, messages, the knowledge base and its search, the ingestion queue, agent traces |
| **Real-time** | Supabase Realtime | The API broadcasts messages, streamed replies and agent progress to the widget over WebSocket |
| **Authentication** | Supabase Auth | Google and email/password login for dashboard users |
| **Slack Integration** | Slack Web API + Events API | Sends visitor messages to Slack, receives agent replies via webhook |
| **AI Agent** | LangGraph, Claude via OpenRouter | Answers visitors from the knowledge base or escalates (section 6) |
| **Ingestion Worker** | Python on AWS ECS Fargate | Crawls, chunks and embeds knowledge sources (section 7) |
| **Hosting** | Vercel | Deploys the Next.js app; `public/widget.js` is served via Vercel's Edge CDN |
| **Styling** | Tailwind CSS | Dashboard UI styling |

---

## 3. Technical Architecture

The system consists of five main components:
1. **Embeddable Widget (Frontend)**: A lightweight Preact app in a Shadow DOM, injected via a `<script>` tag.
2. **Backend Application**: The core API server handling widget requests, database interactions, and Slack webhooks.
3. **AI Agent**: A LangGraph graph that runs inside the backend, once per visitor message.
4. **Ingestion Worker**: A separate Python service that indexes knowledge sources from a Postgres queue.
5. **Slack Platform Integrations**: Slack OAuth for installation, Web API for sending messages, and Events API for receiving team replies.

### System Architecture Diagram

```mermaid
graph TD
    subgraph Client Environments
        Visitor[Website Visitor] --> |Interacts| Widget[Chat Widget]
        Owner[Site Owner] --> Dashboard[Dashboard]
    end

    subgraph Backend Infrastructure
        API[Next.js API]
        Agent[AI Agent]
        DB[(PostgreSQL + pgvector)]
        WS[Supabase Realtime]
        Worker[Ingestion Worker]
    end

    LLM[Claude via OpenRouter]

    subgraph Slack Ecosystem
        SlackAPI[Slack Web API]
        SlackEvents[Slack Events API]
        Team[Support Team in Slack]
    end

    Widget -- "REST (send message)" --> API
    WS -. "WebSocket (messages, streamed reply, progress)" .-> Widget
    Dashboard -- "Manage sites and knowledge" --> API

    API -- "Read / write" --> DB
    API -- "Broadcast" --> WS
    API -- "AI mode" --> Agent
    Agent <--> LLM
    Agent -- "Hybrid search, save reply" --> DB
    Agent -- "Deltas, status" --> WS

    DB -- "Queued jobs" --> Worker
    Worker -- "Indexed content" --> DB

    Agent -- "Escalate" --> SlackAPI
    API -- "Human mode: chat.postMessage" --> SlackAPI
    SlackAPI --> Team
    Team -- "Reply in thread" --> SlackEvents
    SlackEvents -- "Webhook" --> API
```

---

## 4. Database Schema (Simplified Per-User Model)

We are using a streamlined schema: 1 User -> N Sites. A user can have up to 10 sites. Each Site holds its widget configuration and the Slack channel its chats go to. Slack workspaces belong to the user, so several sites can share one.

### Entity Relationship Diagram

Core chat tables, with the main columns only. The migrations in `supabase/migrations` are the source of truth.

```mermaid
erDiagram
    USERS ||--o{ SITES : "owns"
    USERS ||--o{ SLACK_CONNECTIONS : "connects"
    SLACK_CONNECTIONS ||--o{ SITES : "used by"
    SLACK_CONNECTIONS ||--o{ CONVERSATIONS : "holds thread of"
    SITES ||--o{ CONVERSATIONS : "receives"
    CONVERSATIONS ||--o{ MESSAGES : "contains"
    MESSAGES ||--o| AGENT_RUNS : "triggers"
    AGENT_RUNS ||--o{ AGENT_STEPS : "records"
    SITES ||--o{ KNOWLEDGE_SOURCES : "has"
    KNOWLEDGE_SOURCES ||--o{ KNOWLEDGE_CHUNKS : "split into"

    USERS {
        uuid id PK
        uuid auth_user_id FK "auth.users"
        string email
        string name
        timestamp created_at
        timestamp updated_at
    }

    SITES {
        uuid id PK
        uuid user_id FK
        string name
        uuid slack_connection_id FK "Must belong to the same user"
        string slack_channel_id "Where this site's chats are routed"
        string primary_color
        string welcome_message
        string[] allowed_domains
        boolean ai_agent_enabled
        string ai_agent_instructions
        timestamp created_at
        timestamp updated_at
    }

    SLACK_CONNECTIONS {
        uuid id PK
        uuid user_id FK
        string workspace_id "Unique per user"
        string workspace_name
        string bot_token "Encrypted; service role only"
        timestamp created_at
        timestamp updated_at
    }

    CONVERSATIONS {
        uuid id PK
        uuid site_id FK
        uuid visitor_id "Random, generated per conversation"
        string session_token_hash "Hash of the widget session token"
        uuid slack_connection_id FK "Workspace the thread is in"
        string slack_channel_id "Channel the thread is in"
        string slack_thread_ts "Timestamp of root message"
        enum status "open, closed"
        enum mode "ai, human"
        enum escalation_reason
        string escalation_summary
        timestamp escalated_at
        timestamp created_at
        timestamp updated_at
    }

    MESSAGES {
        uuid id PK
        uuid conversation_id FK
        enum sender_type "visitor, agent, ai"
        string sender_id "Slack user ID for team replies"
        string content
        uuid in_reply_to FK "Unique: one AI reply per visitor message"
        string slack_event_id "Unique: ignores repeated Slack events"
        jsonb metadata
        timestamp created_at
        timestamp updated_at
    }

    AGENT_RUNS {
        uuid id PK
        uuid visitor_message_id FK "Unique: one run per message"
        enum status "running, completed, failed"
        enum outcome "answered, escalated, superseded, skipped"
        int latency_ms
        numeric cost_usd
    }

    AGENT_STEPS {
        uuid id PK
        uuid run_id FK
        enum kind "node, llm, tool"
        string name
        int duration_ms
    }

    KNOWLEDGE_SOURCES {
        uuid id PK
        uuid site_id FK
        enum type "url, file, text"
        int active_version
    }

    KNOWLEDGE_CHUNKS {
        uuid id PK
        uuid source_id FK
        int version
        string content
        vector embedding
    }
```

### Table Definitions
*   **`users`**: Individual dashboard users (e.g., Indie Hackers, Founders).
*   **`sites`**: The website, its widget settings, and where its chats go in Slack (a connection and a channel). A trigger limits each user to 10.
*   **`slack_connections`**: A Slack workspace a user has authorized, with its bot token. Authorized once and reused by any of the user's sites, which may even share a channel. Deleting one clears the channel of its sites and the threads of its conversations.
*   **`conversations`**: Support threads tied to a specific site. Maps a visitor's session to a Slack thread (workspace, channel and `slack_thread_ts`). The thread's location is stored here, not read from the site, so open chats survive a site changing channel. `mode` decides whether the AI or the team handles the next message.
*   **`messages`**: Individual chat messages. Differentiated by `sender_type` (`visitor`, `agent` for a human in Slack, `ai` for the AI agent). `metadata` stores the agent's risk level and the chunks it says it used; neither is shown to the visitor or changes what is sent.
*   **`knowledge_sources`**: A site's knowledge base entries: web links (one page or a same-site crawl of up to 20 pages), uploaded documents (PDF, DOCX, TXT, Markdown in the private `knowledge-files` Storage bucket) and pasted text. `active_version` points at the live version.
*   **`knowledge_pages`** / **`knowledge_chunks`**: The fetched pages/documents and their chunks, per version. Chunks carry a content hash, a generated full-text `tsvector`, and a pgvector embedding (1024 dims) with the model that produced it.
*   **`knowledge_jobs`**: The ingestion queue (one live job per source), consumed by the ingest worker.
*   **`knowledge_conflicts`**: Pairs of near-identical passages from different sources that say different things (e.g. an old PDF and an updated page), shown in the dashboard.

*   **`agent_runs`** / **`agent_steps`**: One row per AI turn and per step in it. The unique `visitor_message_id` also guarantees one turn per message.
*   **`agent_judgements`**, **`eval_runs`**, **`eval_results`**: Tables for answer-quality scoring. Nothing writes to them yet.
*   **`billing_subscriptions`**, **`billing_checkout_sessions`**: Billing schema. The application code doesn't use it yet.

All fixed value sets in these chat, knowledge and agent tables are Postgres enums (`conversation_mode`, `message_sender_type`, `escalation_reason`, `knowledge_source_type`, ...), mirrored in `lib/types/enums.ts` and `services/ingest-worker/src/ingest_worker/enums.py`.

---

## 5. API & Integration Endpoints

### 5.1 Client-Facing API (Widget)
*   `GET /api/widget/config?site_id={id}`: Widget settings. A fallback: the loader first reads a static per-site JSON file from the public `widget-config` Storage bucket.
*   `POST /api/widget/conversations`: Initialize a new conversation.
*   `POST /api/widget/messages`: Send a new message from the visitor. Returns `awaitingReply: true` when the AI should answer.
*   `POST /api/widget/reply`: Runs the AI turn for a visitor message and stays open until it ends. The reply streams over Realtime; the response returns `{ outcome, message }` in case the final broadcast was missed.
*   `POST /api/widget/handoff`: Called by the widget when `/reply` fails or goes silent. Hands the conversation to a human unless that message was already answered.
*   `GET /api/widget/messages`: Conversation history.

### 5.2 Knowledge Base
*   Server actions in `app/actions/knowledge.ts`: add/edit/re-sync/delete sources, signed file uploads straight to Supabase Storage, sync schedule, webhook URL, AI agent settings. They only write rows and call `enqueue_knowledge_job()`; the worker does the processing.
*   `POST /api/knowledge/hooks/{sourceId}?token=...`: Per-source sync webhook for CMS publish hooks and deploy pipelines (token stored hashed, rate-limited to one sync per minute).

### 5.3 Slack Integration
*   `GET /api/slack/install`: Initiates Slack OAuth flow.
*   `GET /api/slack/oauth_redirect`: Exchanges code for access token and saves it to `slack_connections`, then links the site.
*   `GET` / `POST /api/slack/channels`: Lists channels for the dashboard's picker, and saves the chosen one.
*   `DELETE /api/slack/disconnect?connection_id={id}`: Removes a workspace from all of the user's sites. Uninstalls the Slack app unless another account uses that workspace; new connections to the workspace are blocked while that runs. (Disconnecting one site is a plain `sites` update.)
*   `POST /api/slack/events`: Receives team replies from Slack threads. Matches the conversation on workspace, channel and thread.

---

## 6. AI Agent and Escalation

```mermaid
sequenceDiagram
    participant V as Visitor (widget)
    participant M as /api/widget/messages
    participant R as /api/widget/reply (LangGraph turn)
    participant DB as Supabase
    participant LLM as Claude via OpenRouter
    participant S as Slack
    V->>M: message
    M->>DB: save visitor message
    M-->>V: 201 (awaitingReply)
    V->>R: visitorMessageId (request stays open)
    R->>DB: claim agent_runs row (one turn per message)
    R-->>V: typing
    R->>DB: history
    Note over R: guard: an explicit request for a human escalates here
    R->>DB: match_knowledge_chunks (full-text + vector)
    loop tool loop (at most 2 extra searches)
        R->>LLM: history + knowledge, tools bound
        LLM-->>R: search_knowledge → status broadcasts (steps so far, with the query)
    end
    alt respond tool
        R-->>V: delta broadcasts (cumulative reply text)
        R->>DB: save 'ai' message (in_reply_to)
        R-->>V: message broadcast replaces the draft
    else escalate_to_human, guard, timeout or error
        R-->>V: status broadcast ("Bringing in a teammate…")
        R-->>V: stream_abort (if a draft was showing)
        R->>DB: mode = 'human' (atomic, once)
        R->>S: thread root: reason, summary, transcript
        R-->>V: handoff message
        S-->>V: team replies flow back as today
    end
    R-->>V: 200 { outcome, message }
    opt /reply failed (5xx, network) or silent for 15s
        V->>DB: POST /api/widget/handoff → escalate (agent_error, source widget)
    end
```

*   **Turn execution:** the turn runs inside the `/reply` request, which is also handed to `after()` so it finishes if the visitor closes the tab. The graph (`lib/agent/graph.ts`, run by `lib/agent/turn.ts`) is `load_context → guard → retrieve → agent ⇄ tools → respond | escalate`, and `guard` can go straight to `escalate`.
*   **Never silent:** a failure before any reply text is retried once. Any other failure, no reply text within 10s, or a reply still streaming at 30s, hands off with `agent_error`. If the server crashes, the widget calls `/handoff` itself.
*   **Progress:** extra searches (with the query) and handoffs are broadcast as `status` events and shown in the typing bubble. The first retrieval isn't shown.
*   **Tracing:** each turn writes an `agent_runs` row and its `agent_steps` (timings, tokens, cost, content) to our own DB. Content is cleared after 30 days.
*   New conversations start in `mode = 'ai'` when the site has the agent enabled; otherwise everything goes to Slack as before.
*   Escalation reasons: `visitor_requested` (a fast regex for explicit asks, plus the model for paraphrases and other languages), `high_risk` (billing disputes, account access, legal, privacy, safety, angry visitors, anything account-specific), `unanswerable` (not covered by the knowledge base) and `agent_error` (any failure, refusal or timeout fails safe to a human).
*   AI conversations never touch Slack until they escalate. In the widget, AI replies are labelled "{site name} Bot" and team replies with the site name.
*   Model: `anthropic/claude-sonnet-5.5` through OpenRouter's Anthropic-compatible Messages endpoint (LangChain `ChatAnthropic` with an OpenRouter base URL), low effort, with tools: `search_knowledge`, `respond` and `escalate_to_human`. The turn must end with `respond` or `escalate_to_human`. Embeddings: `voyageai/voyage-4-large` through OpenRouter. One `OPENROUTER_API_KEY` covers both.

## 7. Ingestion Worker

A Python service in `services/ingest-worker`, deployed on AWS ECS Fargate (`infra/ingest-worker`). It wakes on `NOTIFY knowledge_jobs`, claims jobs with `FOR UPDATE SKIP LOCKED` and a renewable lease, and re-crawls URL sources on their schedule (6h, daily, weekly or manual).

*   **Versioned re-indexing:** each sync builds version N+1 next to the live version N and swaps it in one transaction (`write_and_activate()` in the worker). The agent never sees half-updated content or old and new copies of a chunk together; a failed sync keeps N serving.
*   **Incremental:** conditional GETs (ETag / Last-Modified), page content hashes and chunk hashes mean unchanged pages are skipped and only edited chunks are re-embedded.
*   **Outage safe:** 404/410 removes a page; timeouts, 5xx and 429 keep the previous copy (marked stale); if most pages fail, the sync doesn't activate and retries with backoff.
*   **Duplicates and conflicts:** retrieval dedupes identical chunks across sources (keeping the most recently synced), the agent prefers the most recently updated source, and likely contradictions are flagged in `knowledge_conflicts`.
*   **SSRF protection:** every hop of every fetch must resolve to a public IP (cloud metadata endpoints included in the block list).

## 8. Security & Privacy

1.  **Slack Signature Verification**: Verify the `X-Slack-Signature` on all requests to `/api/slack/events`.
2.  **CORS & Allowed Domains**: Enforce CORS rules based on the `allowed_domains` specified in `sites`.
3.  **Token Storage**: Slack bot tokens (`xoxb-`) are encrypted at rest with AES-256-GCM, in a column the browser's database role can't read.
4.  **Knowledge data**: All knowledge tables have owner-only read RLS; writes happen server-side after an ownership check, or in the worker. Queue and retrieval RPCs are executable by the service role only. Sync webhook tokens are stored as SHA-256 hashes.
5.  **Prompt injection**: Knowledge content and visitor messages are passed to the model as delimited data, the model has only three tools: search this site's knowledge base, reply, or escalate to a human. It can't read or change accounts, orders or other sites' data. This limits the damage from an injection but doesn't prevent one.

---

## 9. Finalized Decisions

1. **Slack Channels**: Both Public and Private channels are supported, so the app requests `groups:history` alongside `channels:history`.
2. **File Uploads**: Visitors can only send text. Site owners can upload knowledge base documents (PDF, DOCX, TXT, Markdown up to 20 MB) to a private Storage bucket via signed URLs.
