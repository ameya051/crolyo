# Plan: LangGraph agent on Vercel (Node)

Status: **approved, local-first**. Every phase is built and run end to end on a local machine (`next dev` plus the local widget) before anything is deployed. A Cloudflare migration may follow later. To keep that easy, the turn uses no Vercel-specific APIs beyond `after()`, which maps to `ctx.waitUntil()` on Workers. Nothing has been installed or edited yet.

## Where we are today

Today each turn runs as a fixed pipeline inside Next's `after()`, with exactly one LLM call and no tools:

1. Regex guard (`lib/agent/guards.ts`).
2. Retrieve context (`lib/knowledge/retrieve.ts`).
3. `decideReply`, which returns structured output (`lib/agent/respond.ts`).
4. Answer, or escalate (`lib/escalation.ts`).

Other current behaviour:

- **Handoff is one-way.** It flips `conversations.mode` from `ai` to `human`, and nothing ever switches it back.
- **A killed turn is lost silently.** `app/api/widget/messages/route.ts` sets `maxDuration = 60`. If the function is killed mid-turn, nothing escalates and the visitor waits forever.
- **Replies arrive all at once.** The visitor sees a typing bubble for the whole turn (5–15s), then the full reply.
- **There is no server-side LLM tracing.** Commit e5ece58 removed PostHog tracing because it sent prompts and knowledge text to a third party.
- **Ingest runs on an always-on Fargate Spot task** (`infra/ingest-worker`). This plan doesn't touch it.

## Decisions made

| Topic | Decision |
|---|---|
| Workflows in scope | Tool use, hand back to AI, smarter retrieval. Draft approval in Slack is not in scope. |
| Runtime | LangGraph.js inside the Next app, on Vercel Functions (Fluid compute). No separate service. |
| Turn execution | **Direct.** The widget calls `/api/widget/reply`, which runs the turn and stays open until it finishes. No queue and no cron job. |
| Failure handling | Retry once inside the turn, then hand off to a human. If no reply text has started within 10s, hand off. If the server crashes, the widget sees its request fail and asks for a handoff. |
| Checkpointer | **Not used for now.** Nothing ever resumes a turn. It can be added later for interrupts such as draft approval. |
| LLM client | `ChatAnthropic` (`@langchain/anthropic`) through OpenRouter's Anthropic endpoint |
| First tools | `search_knowledge`, `escalate_to_human` |
| Hand back trigger | Slack button |
| Escalation | Stays in TS (`lib/escalation.ts`). No port, no duplicate copy. |
| Streaming | Reply text streams to the widget over Supabase Realtime broadcasts |
| Ingest worker | Unchanged, stays on Fargate |
| Rollout | Hard cutover, no flag. Verified locally first, then deployed. |
| Observability | Owner-only dashboard in our own DB: run traces, aggregate metrics, offline evals, online judging |
| Trace retention | Content is deleted after 30 days. Metrics are kept. |

## Summary

The single LLM call in `lib/agent/` becomes a LangGraph.js graph with a tool loop. Once the visitor's message is saved, the widget makes a second request, which runs the AI turn and stays open until the turn is done. The reply streams to the widget as it is generated. If that request fails because the server crashed, the widget asks for a human.

- **Latency.** Typing indicator within about 150ms. First words of the reply in about 1–1.5s, then the rest streams in. If no reply text has started within 10s, a human is brought in.
- **Tool loop.** Context is retrieved before the first model call, so most turns are a single LLM call. The model can call `search_knowledge` again (at most 2 extra searches) when the first results aren't enough. It must end with either `escalate_to_human` or the final `respond` tool.
- **Never silent.** Every failure ends with a reply or a human handoff, including a server crash mid-turn.
- **Hand back.** A Slack button lets a human return the conversation to the AI.
- **Tracing.** Every run is traced into Supabase. An admin-only dashboard shows the traces, metrics, and evals.
- **No new infrastructure.** No queue, no cron job, no worker. Everything deploys with the app.

## Design

### Turn execution and failure handling

- **Two requests from the widget.**
  1. `POST /api/widget/messages` saves the visitor message and returns it straight away, as today, with `awaitingReply: true`. It no longer starts the turn, and `after()` is removed.
  2. On `awaitingReply`, the widget immediately calls a new route, `POST /api/widget/reply { visitorMessageId }`. It broadcasts `typing`, runs the turn, and **stays open until the turn has finished**, then returns `{ outcome }` (answered, escalated, or superseded). The reply text itself still reaches the widget over Realtime (see Streaming), not in this response.

  Splitting the work this way keeps message sending fast and unchanged, so the composer isn't blocked while the AI works. It costs one extra round trip (about 50–100ms) before the turn starts. When the AI is off for a site or conversation, `POST /messages` keeps today's Slack relay and returns `awaitingReply: false`.
- **One turn per message.** `/reply` first inserts an `agent_runs` row keyed by `visitor_message_id` (unique) with `status = running`. If the row already exists, from a double click, a retried request or a second tab, the call returns without running a second turn. The row is also the trace record (see Observability).
- **Visitor closes the tab.** The turn's promise is also handed to `after()`, so the function keeps running until the turn finishes even if the visitor disconnects. The reply is saved and appears when they come back. The spike confirms this on Vercel. On Cloudflare the equivalent is `ctx.waitUntil()`.
- **Timeouts.**
  - **Turn timeout: 10s to first reply text.** If no reply text has started streaming within 10s, and the model hasn't chosen to escalate, the turn hands off to a human. Most turns start streaming in about 1.5s. Once text is streaming the visitor isn't waiting, so the rest of the reply may take up to 30s in total to finish. Both limits are enforced with an `AbortSignal`, so the turn really stops.
  - **Model call timeout: 5s to the first chunk,** so one retry fits inside the 10s turn timeout. It covers only the first chunk, because a long reply takes several seconds to stream.
  - **Turn limits:** at most 2 extra searches and a recursion limit of about 8. Exceeding either escalates.
  - **`maxDuration` stays at 60** on `/reply`. That is only the ceiling at which Vercel kills the function, not how long the visitor waits. It covers the 30s streaming cap, the Slack escalation post, and the online judge.
- **Showing progress.** When `search_knowledge` runs, the turn broadcasts `status` with text such as "Checking our help docs…", which the widget shows in the typing bubble. The visitor sees work happening, not a silent wait.
- **Retry inside the turn.** If the agent node fails before any reply text has streamed, it is retried once in the same function: a model timeout, a 5xx or 429 from OpenRouter, or a malformed tool call. The SDK's own single retry for connection errors stays on.
- **Handoff by the turn.** Every other failure escalates with reason `agent_error`, as it does today. That covers a second failure, any failure after streaming has started, and a turn timeout. If a draft bubble is showing, `stream_abort` goes out first.
- **Handoff by the widget (server crash).** If the server crashes mid-turn, no code of ours runs to hand off, but the widget's `/reply` request fails. On a network error or a 5xx response, the widget calls a new route, `POST /api/widget/handoff { visitorMessageId }`:
  - It escalates with reason `agent_error` and metadata `source: "widget"`, but only if the conversation is still in AI mode and that visitor message has no AI reply yet. Otherwise it does nothing.
  - The conditional `ai→human` update and the Slack thread claim are already race-safe, so a double trigger is harmless.
  - The widget retries `/handoff` up to 3 times over about 10s, in case the crash was a brief outage.
  - **Backstop for a server that hangs without crashing:** if the widget has seen no `delta`, no `status` and no response 15s after calling `/reply`, it cancels the request and calls `/handoff` itself. The server's own 10s turn timeout normally fires first, so this only matters when the server is stuck.
- **Idempotent reply.** A unique, nullable `messages.in_reply_to` column holds the visitor message id. It links each reply to its question for the dashboard, and it guarantees one AI reply per visitor message. Before streaming starts, the turn re-checks that the conversation is still in AI mode. A turn that the widget has already handed off therefore stops instead of posting a late reply.

### Graph (`StateGraph`)

```
load_context ─► guard ─► agent ⇄ tools(search_knowledge)
      │           │        ├─► respond   (terminal tool: reply, risk_level, used_chunk_ids; reply is streamed)
      ▼           ▼        └─► escalate  (tool, or timeout/limit/error fallback)
    (exit)   escalate
```

- **`load_context`** keeps today's semantics from `run-turn.ts`:
  1. Exit if `mode` isn't `ai`.
  2. Load the last 20 messages.
  3. Exit if a newer visitor message exists (supersede check). The run is marked `superseded`.
  4. Run the regex guard.
  5. Pre-retrieve. The query embedding starts concurrently with the history load. The hybrid search RPC runs right after.

  The `typing` broadcast is sent by `/reply` before the graph starts.
- **`agent`** calls `ChatAnthropic` with the tools bound and the pre-retrieved chunks in the last user turn (as `buildMessages` does today). The model must end by calling `respond` or `escalate_to_human`. This replaces the structured `DecisionSchema`.
- **Timeouts and limits.** As described in Turn execution: 10s to first reply text, 30s in total, at most 2 extra searches, and a recursion limit of about 8. Exceeding any of them escalates with reason `agent_error`.
- **`respond`** streams the reply (see Streaming). It filters `used_chunk_ids` down to chunks that were actually retrieved, then inserts the `ai` message (with `in_reply_to`) and broadcasts it.
- **`escalate`** calls the existing `escalateConversation` from `lib/escalation.ts`.
- **Reuse.** `guards.ts`, the prompt text from `prompt.ts`, `retrieve.ts`, `embed-query.ts`, `realtime.ts`, and `escalation.ts` are reused as they are. `respond.ts` and `run-turn.ts` are replaced.
- **No checkpointer.** The graph is compiled without one. State lives in memory for the length of the turn, and the DB `messages` table stays the source of truth.

### Streaming

- **Source.**
  - `respond`'s input schema puts `reply` first, so it is generated first.
  - The agent node streams the model (`.stream()` on the bound model). Tool-argument deltas arrive as `tool_call_chunks`. A partial JSON parser yields the `reply` string as it grows. That is LangChain's own accumulated `tool_calls` if it parses partial arguments, otherwise the `partial-json` package. The spike confirms which one.
  - We know the tool name from the first chunk, before any arguments arrive. If the model picks `escalate_to_human`, nothing is streamed.
- **Before the first delta.** The turn re-checks `mode`. Streamed text can't be taken back, so this is the last point to abort cleanly. It is also where retries stop being allowed.
- **Transport.**
  - Deltas are sent through the existing REST broadcast in `lib/realtime.ts` (`ConversationEvent` gains `delta` and `stream_abort`). No websocket is held open from the function.
  - Sends are coalesced: at most one request is in flight at a time, about every 80–100ms (`STREAM_FLUSH_MS`), always carrying the latest text.
  - The payload is `{ stream_id, seq, text }`, where `text` is the cumulative reply so far, not just the new part. Dropped or out-of-order deltas therefore don't corrupt the bubble: the widget keeps the highest `seq`.
- **Finish.**
  - `stream_id` is a pre-generated UUID that becomes `messages.id`. The final `message` broadcast replaces the draft bubble with the persisted message.
  - The reply is capped at 2000 characters, matching the `messages.content` CHECK.
- **Failure mid-stream.** The turn broadcasts `stream_abort { stream_id }`, and the widget drops the draft. Then it escalates with reason `agent_error`.
- **Human takes over mid-stream.** This is rare. The stream finishes and the message is saved. The human sees it in the Slack transcript.
- **Widget (`widget/chat.tsx`).**
  - Handles `delta` by rendering a draft bubble keyed by `stream_id`, which hides the typing bubble.
  - Swaps the draft for the persisted message when the matching `message` event arrives.
  - Handles `stream_abort` by dropping the draft.
  - Handles `status` by showing its text in the typing bubble.
  - Calls `/reply` after a message is sent, and `/handoff` when `/reply` fails or shows no sign of life for 15s (see Turn execution).
  - When `/reply` returns, the widget refetches messages if the reply hasn't already arrived over Realtime, for example because a broadcast was missed. This replaces today's 45s typing timer (`TYPING_TIMEOUT_MS`).
- **Quota.** One reply is about 50–60 delta messages. The Realtime free tier (2M messages/month) covers roughly 30k streamed replies a month.

### Latency details

- **Prompt caching.** Add `cache_control` to the static system prompt and the per-site block. `prompt.ts` says the prompt is frozen for caching, but no cache marker is set today.
- **Warm clients.** The model client and the Supabase admin client are created at module scope, so warm Fluid instances reuse their connections.
- **Same region.** The Vercel function region for `/api/widget/*` and the Supabase project are in the same region.

### Hand back to AI

- **Button.** The escalation root message gets a "Return to AI" button (Block Kit).
- **New route `app/api/slack/interactions/route.ts`.** It verifies the signature, runs a conditional `human→ai` UPDATE (only when `ai_agent_enabled` is true), and replaces the button with "Returned to AI by @user".
- **After hand-back.** The AI answers the next visitor message. No turn starts immediately.
- **Re-escalation.** `escalateConversation` reuses the existing `slack_thread_ts` and posts "Escalated again: <reason>" in that thread instead of starting a new root.
- **Implicit takeover (not yet confirmed).** If a human posts in the thread while `mode` is `ai`, `/api/slack/events` flips it to `human`. Without this, the human and the AI would both answer.
- **Manual step.** Enable Interactivity in the Slack app config.

### Observability (content stays in our DB)

- **Tracing.** A custom LangChain callback handler (`BaseCallbackHandler`) writes two tables:
  - `agent_runs`, one row per turn (the same row as the turn record): status, outcome, reason, model, latency, time to first token, tokens, cost, retry count.
  - `agent_steps`, one row per node, LLM call, or tool call: timings, tokens, and content as jsonb.
- **Retention.** A daily `pg_cron` job inside Supabase, created in the migration, clears content columns older than 30 days. Metrics are kept. The job runs in the database, so the app needs no scheduler.
- **Access.** All new tables have RLS enabled with no policies, so only the service role can read them.

### Dashboard

- **Route and access.** New `app/(admin)/admin/ai/*`. Access is limited to an `ADMIN_EMAILS` env allowlist, checked server-side in `proxy.ts` and in the layout. Reads go through the admin client.
- **Metrics.** Escalation rate by reason, answer rate, p50/p95 time to first token and total latency, retry, turn-timeout and widget-handoff counts, and tokens and cost per site per day. Built on SQL RPCs, with shadcn charts. This adds Recharts as a new dependency (not yet confirmed).
- **Runs.** A list of runs, plus a step timeline for each run.
- **Evals and judgements.** Results pages for offline evals and online judge scores.

### Evals

- **Offline.**
  - Test cases live in `evals/cases.jsonl`. Each case has inline knowledge chunks, the conversation history, and expectations: `should_escalate`, the escalation reason, and `must_mention` / `must_not_mention`.
  - `bun scripts/eval.ts` runs the real graph with a fake retriever and no-op DB, Slack, and broadcast adapters.
  - Scoring uses assertions plus an LLM judge. Results go to `eval_runs` and `eval_results`.
  - You run it manually. It is not in CI, to avoid the cost.
- **Online.**
  - After an answered turn, a share of turns is sampled (`JUDGE_SAMPLE_RATE`, default 20%).
  - A judge model (`JUDGE_MODEL`, configurable, default Haiku) scores the answer from 1 to 5, with a rationale. It covers groundedness against the retrieved chunks, helpfulness, and tone.
  - Judging runs in the `/reply` function after the reply has been saved and broadcast, through `after()`, so it never delays a reply. A judge failure is logged and ignored. Scores go to `agent_judgements`.

### Local development

- **App.** `next dev`. Turns run in-process, exactly as they will in production.
- **Database.** Whatever `.env.local` points at today. New migrations are applied with the Supabase CLI.
- **Widget.** `bun run build:widget`, then the existing local test page for the widget, with an embed pointed at `localhost`.
- **Slack.** Escalation posts work without changes, since they are outbound calls. The "Return to AI" button and the events route need a public URL, so they are tested through a tunnel such as `cloudflared tunnel` or `ngrok`, with the Slack app's Interactivity and Events URLs pointed at it. This is a manual step.
- **Logging.** Each turn logs its run id, node timings, retries and time to first token through `lib/logger.ts`, so a local run can be followed in the terminal before the dashboard exists.
- **Fault injection.** A dev-only `AGENT_FAULT` env var (`model_error_once`, `model_error_always`, `slow_model`, `error_mid_stream`, `crash`, `hang`) makes the failure paths easy to trigger by hand. It is ignored when `NODE_ENV=production`.
- **Local acceptance checklist.** All of these must pass before deploying:
  1. A simple question gets a streamed answer. The draft bubble grows, then is replaced by the saved message, and the visitor sees no duplicate.
  2. A question that needs a second search triggers `search_knowledge`, and the trace shows it.
  3. "Talk to a human" escalates through the guard. A high-risk question escalates through the tool. Both post to Slack.
  4. `model_error_once` gets retried, and the visitor still gets an answer. `model_error_always` hands off to a human.
  5. `error_mid_stream` drops the draft bubble and escalates with reason `agent_error`. `slow_model` hands off to a human 10s after the message is sent.
  6. `crash` makes `/reply` fail without escalating, and the widget hands off through `/handoff` (`source: "widget"`). `hang` gets handed off by the widget's 15s backstop. Closing the tab mid-turn still saves the reply.
  7. Two quick visitor messages lead to one answer, which uses both messages (the supersede check).
  8. The hand-back button returns the conversation to the AI, and the next message gets an AI answer (through the tunnel).
  9. `vitest run`, `eslint` and `next build` pass.

### Dependencies and env

- **New dependencies:** `@langchain/langgraph`, `@langchain/core`, `@langchain/anthropic`, and possibly `partial-json`. `@anthropic-ai/sdk` is removed if nothing else uses it after the cutover.
- **New env:** `JUDGE_MODEL`, `JUDGE_SAMPLE_RATE`, `STREAM_FLUSH_MS`, `ADMIN_EMAILS`, and the dev-only `AGENT_FAULT`. Existing env (`OPENROUTER_API_KEY`, `AGENT_MODEL`, `EMBEDDING_*`, `ENCRYPTION_KEY`, Supabase keys) is reused.

## Phases (one PR each)

Each phase is finished when it runs locally and its part of the local acceptance checklist passes. Deploying to Vercel happens once, after phase 3, when the whole checklist passes.

0. **Spike (about half a day, not merged, run locally).** Test the riskiest assumptions first:
   - `ChatAnthropic` against OpenRouter's Anthropic endpoint. Check tool calls, `effort`, and prompt caching on the system prompt.
   - Streaming: OpenRouter passes tool-argument deltas through, LangChain JS exposes them as `tool_call_chunks`, and partial parsing yields `reply` incrementally. Measure time to first token.
   - **Fallback if `ChatAnthropic` or tool-argument streaming fails:** `ChatOpenAI` on OpenRouter's OpenAI-compatible endpoint. This needs your approval before switching.
1. **Schema and graph.**
   - New migration: `messages.in_reply_to` (unique, nullable), `agent_runs`, `agent_steps`, `agent_judgements`, `eval_runs`, `eval_results`, and the `pg_cron` retention job.
   - The new `lib/agent/` graph, tools, streaming, retry and fault injection, and the tracing callback. Not wired to the message route yet.
   - vitest coverage:
     - Graph paths, using a fake chat model that emits scripted tool calls.
     - Streaming: partial-JSON extraction, cumulative deltas, send coalescing, the abort path, and the 2000-character cap.
     - Retry: a retry before the first delta, no retry after it, and handoff on a second failure.
     - Turn limits: a third search, or going past the recursion limit, escalates.
     - Timeouts: handoff when no reply text has started by 10s, no handoff once streaming has started, and a stop at the 30s cap.
     - One turn per message: a second `/reply` call for the same visitor message doesn't start a second turn.
     - `/handoff`: it escalates when there's no AI reply yet, and does nothing when the message was already answered or the conversation is already with a human.
2. **Agent cutover.**
   - `app/api/widget/messages/route.ts`: POST stops starting the turn, and `after()` and `maxDuration` are removed from it.
   - New routes `app/api/widget/reply/route.ts` (`maxDuration = 60`) and `app/api/widget/handoff/route.ts`, both using the existing widget session auth.
   - The widget calls `/reply` and `/handoff`, and gets delta, status, draft, and abort handling. `public/widget*.js` is rebuilt. This builds on the redesigned widget from commit aebfc99.
   - The function region is pinned to the Supabase region.
   - Delete `lib/agent/respond.ts` and `run-turn.ts` and their tests.
   - Update `ARCHITECTURE.md`.
3. **Hand back to AI.** The Slack button, the interactions route, re-escalation in the existing thread, and the implicit takeover. Tested through a tunnel.
   - **Deploy step.** Once the whole local acceptance checklist passes: a preview deployment for a smoke test, then production. Set the new env vars in Vercel, pin the region, and run the migration against production.
4. **Dashboard.** Metrics, the runs list and run timeline.
5. **Evals.** The offline runner with about 20 seed cases derived from the current prompt's rules, online judging, and the evals and judgements dashboard pages.

## Trade-offs

- **Faster replies than today.** First words appear in about 1–1.5s instead of a 5–15s wait. Most turns stay at one LLM call. Only turns that need another search pay for an extra round-trip.
- **No queue.** A turn killed by a crash is not retried by the AI. The widget hands it to a human within seconds. If the visitor has closed the tab, nobody notices the crash, but nobody is waiting either, and their next message starts a fresh turn. If crashes turn out to be common, the dashboard's widget-handoff count will show it, and a queue can be added then.
- **The 10s turn timeout.** A turn that needs both extra searches, or a retry, will sometimes miss it and go to a human. The trade is deliberate: a quick handoff beats a slow answer.
- **No checkpointer.** A retry pays for the LLM call again. With at most one retry, that's cheap.
- **Portability.** The only Vercel-specific call in the turn is `after()`, which becomes `ctx.waitUntil()` on Cloudflare Workers. Next on Workers (OpenNext) is a separate question for that migration.
- **LangGraph.js lags the Python library** in features and examples. This graph is small (one tool loop, two terminal tools), so the risk is low. The spike covers the parts we depend on.
- **Streamed text is final.** Once streaming starts, the reply can't be retracted. The `mode` re-check before the first delta is the last abort point.
- **Rollback.** The hard cutover has no rollback flag, so rolling back means reverting the PR. The safety net is the phase 0 spike and the phase 1 tests.

## Not yet confirmed

- Implicit takeover: a human Slack reply while `mode` is `ai` flips the conversation to `human`.
- Adding Recharts, via shadcn charts, for the dashboard.
- `pg_cron` for the retention job. It needs the extension enabled on the Supabase project, which is a single migration line.
