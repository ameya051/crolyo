import { AIMessage, type AIMessageChunk, type BaseMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";

import type { AgentDeps, StoredMessage } from "@/lib/agent/deps";
import {
  FirstChunkTimeoutError,
  HandedOffError,
  isRetryableModelError,
  MalformedResponseError,
  SearchLimitError,
} from "@/lib/agent/errors";
import { detectHumanRequest } from "@/lib/agent/guards";
import { AGENT_TOOL_SYSTEM_PROMPT, buildMessages, knowledgeBlock, siteContextBlock } from "@/lib/agent/prompt";
import type { StatusReporter } from "@/lib/agent/status";
import type { ReplyStreamer } from "@/lib/agent/stream";
import {
  ESCALATE_TOOL,
  EscalateArgs,
  type EscalateArgsInput,
  RESPOND_TOOL,
  RespondArgs,
  type RespondInput,
  SEARCH_TOOL,
  SearchKnowledgeArgs,
} from "@/lib/agent/tools";
import type { TraceCallbackHandler } from "@/lib/agent/tracing";
import type { EscalateInput } from "@/lib/escalation";
import type { QueryEmbedding } from "@/lib/knowledge/embed-query";
import type { RetrievedChunk } from "@/lib/knowledge/retrieve";
import { logger } from "@/lib/logger";
import type { AgentRunOutcome, ConversationMode, WidgetMessage, WidgetSite } from "@/lib/types";
import { MAX_MESSAGE_LENGTH } from "@/lib/widget";

const HISTORY_LIMIT = 20;
const PRE_RETRIEVE_COUNT = 8;
const SEARCH_RESULT_COUNT = 6;
/**
 * Graph steps (nodes) a turn may take. The longest legal path is
 * load_context, guard, retrieve, agent, tools, agent, tools, agent,
 * respond/escalate = 9 steps; anything beyond that is a loop bug.
 */
export const RECURSION_LIMIT = 10;

export type TurnLimits = {
  /** No reply text within this long (and no escalation chosen) hands off. */
  firstTextTimeoutMs: number;
  /** Hard cap for the whole turn, including streaming. */
  totalTimeoutMs: number;
  /** Per model call: time allowed until the first streamed chunk. */
  firstChunkTimeoutMs: number;
  maxExtraSearches: number;
  flushMs?: number;
};

export const DEFAULT_LIMITS: TurnLimits = {
  firstTextTimeoutMs: 10_000,
  totalTimeoutMs: 30_000,
  firstChunkTimeoutMs: 5_000,
  maxExtraSearches: 2,
};

export type TurnMetrics = {
  llmCalls: number;
  retryCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
};

/** Per-turn context handed to every node through `configurable.turn`. */
export type TurnContext = {
  deps: AgentDeps;
  site: WidgetSite;
  conversationId: string;
  visitorMessageId: string;
  visitorContent: string;
  runId: string;
  /** Query embedding, started before the graph so it overlaps the history load. */
  embedding: Promise<QueryEmbedding | null>;
  streamer: ReplyStreamer;
  /** Shows the visitor what the agent is doing until reply text starts. */
  status: StatusReporter;
  signal: AbortSignal;
  limits: TurnLimits;
  trace: TraceCallbackHandler;
  metrics: TurnMetrics;
  /** Reply text started streaming: the first-text timeout no longer applies. */
  onFirstText(): void;
  /** The turn is ending through escalation or a finished reply: stop both timeouts. */
  onFinalizing(): void;
};

export type Escalation = Omit<EscalateInput, "conversationId" | "site">;

type ToolCall = NonNullable<AIMessage["tool_calls"]>[number];

function replace<T>(fallback: () => T) {
  return Annotation<T>({ reducer: (_current, next) => next, default: fallback });
}

function mergeChunks(current: RetrievedChunk[], next: RetrievedChunk[]): RetrievedChunk[] {
  const seen = new Set(current.map((chunk) => chunk.id));
  return [...current, ...next.filter((chunk) => !seen.has(chunk.id))];
}

const AgentState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: (current, next) => current.concat(next), default: () => [] }),
  history: replace<StoredMessage[]>(() => []),
  chunks: Annotation<RetrievedChunk[]>({ reducer: mergeChunks, default: () => [] }),
  searchCount: replace<number>(() => 0),
  reply: replace<RespondInput | null>(() => null),
  escalation: replace<Escalation | null>(() => null),
  outcome: replace<AgentRunOutcome | null>(() => null),
  replyMessage: replace<WidgetMessage | null>(() => null),
  handoffMessage: replace<WidgetMessage | null>(() => null),
});

type State = typeof AgentState.State;
type Update = typeof AgentState.Update;

function turnOf(config: RunnableConfig): TurnContext {
  const turn = config.configurable?.turn as TurnContext | undefined;
  if (!turn) throw new Error("Agent graph invoked without a turn context");
  return turn;
}

function systemMessage(site: WidgetSite): SystemMessage {
  // Cache breakpoints: the static prompt (shared by every site) and the
  // per-site block. Tool definitions precede the system prompt in the cache
  // prefix, so they are cached too.
  return new SystemMessage({
    content: [
      { type: "text", text: AGENT_TOOL_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
      { type: "text", text: siteContextBlock(site), cache_control: { type: "ephemeral" } },
    ] as unknown as SystemMessage["content"],
  });
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

async function loadContext(_state: State, config: RunnableConfig): Promise<Update> {
  const turn = turnOf(config);
  const [mode, history] = await Promise.all([
    turn.deps.loadMode(turn.conversationId),
    turn.deps.loadHistory(turn.conversationId, HISTORY_LIMIT),
  ]);
  if (mode !== "ai") return { outcome: "skipped" };

  // If the visitor already sent a newer message, that message's turn answers
  // with the full context.
  const latestVisitor = [...history].reverse().find((message) => message.sender_type === "visitor");
  if (latestVisitor?.id !== turn.visitorMessageId) {
    logger.info("agent.turn.superseded", { conversationId: turn.conversationId, runId: turn.runId });
    return { outcome: "superseded" };
  }
  return { history };
}

function guard(_state: State, config: RunnableConfig): Update {
  const turn = turnOf(config);
  if (!detectHumanRequest(turn.visitorContent)) return {};
  return { escalation: { reason: "visitor_requested", metadata: { source: "guard" } } };
}

async function retrieve(state: State, config: RunnableConfig): Promise<Update> {
  const turn = turnOf(config);
  const embedding = await turn.embedding;
  const chunks = await turn.deps.search(turn.site.id, turn.visitorContent, embedding, PRE_RETRIEVE_COUNT, turn.signal);
  return { chunks, messages: buildMessages(state.history, knowledgeBlock(chunks)) };
}

/** Checks the model ended with a usable tool call; validated args replace the raw ones. */
function validateCalls(chunk: AIMessageChunk): ToolCall[] {
  const calls: ToolCall[] = (chunk.tool_calls ?? []).map((call) => ({
    id: call.id ?? "",
    name: call.name,
    args: call.args ?? {},
    type: "tool_call",
  }));
  const first = calls[0];
  if (!first) throw new MalformedResponseError("The model answered without calling a tool");
  if (first.name === RESPOND_TOOL) {
    const parsed = RespondArgs.safeParse(first.args);
    if (!parsed.success || !parsed.data.reply.trim()) throw new MalformedResponseError("Invalid respond arguments");
    first.args = parsed.data;
  } else if (first.name === ESCALATE_TOOL) {
    const parsed = EscalateArgs.safeParse(first.args);
    if (!parsed.success) throw new MalformedResponseError("Invalid escalate_to_human arguments");
    first.args = parsed.data;
  } else if (first.name === SEARCH_TOOL) {
    for (const call of calls) {
      if (call.name === SEARCH_TOOL && !SearchKnowledgeArgs.safeParse(call.args).success) {
        throw new MalformedResponseError("Invalid search_knowledge arguments");
      }
    }
  } else {
    throw new MalformedResponseError(`Unknown tool ${first.name}`);
  }
  return calls;
}

function recordUsage(turn: TurnContext, chunk: AIMessageChunk) {
  const usage = chunk.usage_metadata;
  turn.metrics.inputTokens += usage?.input_tokens ?? 0;
  turn.metrics.outputTokens += usage?.output_tokens ?? 0;
  turn.metrics.cacheReadTokens += usage?.input_token_details?.cache_read ?? 0;
  turn.metrics.cacheWriteTokens += usage?.input_token_details?.cache_creation ?? 0;
  // OpenRouter reports the request cost in the usage block.
  const cost = (chunk.response_metadata?.usage as { cost?: unknown } | undefined)?.cost;
  if (typeof cost === "number") turn.metrics.costUsd += cost;
}

/**
 * One streamed model call. Streams the `respond` reply to the widget as it
 * grows, re-checking that the conversation is still in AI mode right before
 * the first delta (streamed text can't be taken back).
 */
async function callModelOnce(turn: TurnContext, input: BaseMessage[], config: RunnableConfig): Promise<AIMessage> {
  const controller = new AbortController();
  const onTurnAbort = () => controller.abort(turn.signal.reason);
  if (turn.signal.aborted) throw turn.signal.reason;
  turn.signal.addEventListener("abort", onTurnAbort, { once: true });
  const firstChunkTimer = setTimeout(
    () => controller.abort(new FirstChunkTimeoutError(turn.limits.firstChunkTimeoutMs)),
    turn.limits.firstChunkTimeoutMs
  );
  turn.metrics.llmCalls += 1;
  // Started as soon as the model picks `respond`, so the pre-stream mode
  // re-check is usually resolved by the time the first reply text arrives.
  let modeCheck: Promise<ConversationMode | null> | null = null;

  try {
    const stream = await turn.deps.model.stream(input, { callbacks: config.callbacks, signal: controller.signal });
    let accumulated: AIMessageChunk | undefined;
    for await (const chunk of stream) {
      clearTimeout(firstChunkTimer);
      accumulated = accumulated ? accumulated.concat(chunk) : chunk;

      const firstCall = accumulated.tool_calls?.[0];
      const toolName = firstCall?.name || accumulated.tool_call_chunks?.[0]?.name;
      // An escalation streams no reply text, so the first-text deadline no
      // longer applies. The total one stays until the `escalate` node runs:
      // the arguments may still stall or fail validation.
      if (toolName === ESCALATE_TOOL) turn.onFirstText();
      if (toolName !== RESPOND_TOOL) continue;
      if (!turn.streamer.started && !modeCheck) {
        modeCheck = turn.deps.loadMode(turn.conversationId);
        modeCheck.catch(() => undefined); // awaited below; don't report it as unhandled meanwhile
      }

      const reply = (firstCall?.args as { reply?: unknown } | undefined)?.reply;
      if (typeof reply !== "string" || !reply.trim()) continue;
      if (!turn.streamer.started) {
        if ((await modeCheck) !== "ai") throw new HandedOffError();
        turn.onFirstText();
      }
      turn.streamer.update(reply.trimStart());
    }
    if (!accumulated) throw new MalformedResponseError("The model returned an empty stream");

    recordUsage(turn, accumulated);
    return new AIMessage({ content: accumulated.text, tool_calls: validateCalls(accumulated) });
  } catch (error) {
    // Prefer the abort reason (timeout) over the SDK's generic abort error.
    if (turn.signal.aborted) throw turn.signal.reason;
    if (controller.signal.aborted && controller.signal.reason instanceof FirstChunkTimeoutError) {
      throw controller.signal.reason;
    }
    throw error;
  } finally {
    clearTimeout(firstChunkTimer);
    turn.signal.removeEventListener("abort", onTurnAbort);
  }
}

/** Retries once, but only while no reply text has been streamed. */
async function callModel(turn: TurnContext, input: BaseMessage[], config: RunnableConfig): Promise<AIMessage> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await callModelOnce(turn, input, config);
    } catch (error) {
      const retry =
        attempt === 0 &&
        !turn.signal.aborted &&
        !turn.streamer.started &&
        !(error instanceof HandedOffError) &&
        isRetryableModelError(error);
      if (!retry) throw error;
      turn.metrics.retryCount += 1;
      logger.warn("agent.model.retry", {
        runId: turn.runId,
        reason: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

async function agent(state: State, config: RunnableConfig): Promise<Update> {
  const turn = turnOf(config);
  const message = await callModel(turn, [systemMessage(turn.site), ...state.messages], config);
  const calls = message.tool_calls ?? [];
  const [first] = calls;

  if (first.name === RESPOND_TOOL) {
    return { reply: first.args as RespondInput };
  }
  if (first.name === ESCALATE_TOOL) {
    const args = first.args as EscalateArgsInput;
    return {
      escalation: { reason: args.reason, summary: args.summary, reply: args.reply, metadata: { source: "model" } },
    };
  }

  const searches = calls.filter((call) => call.name === SEARCH_TOOL).length;
  if (state.searchCount + searches > turn.limits.maxExtraSearches) {
    throw new SearchLimitError(turn.limits.maxExtraSearches);
  }
  return { messages: [message] };
}

/** Distinct pages (or files / pasted texts) behind the chunks: what a visitor would call an article. */
function countArticles(chunks: RetrievedChunk[]): number {
  return new Set(chunks.map((chunk) => chunk.pageUrl ?? chunk.sourceId)).size;
}

async function runSearch(
  turn: TurnContext,
  call: ToolCall,
  stepId: string
): Promise<{ message: ToolMessage; chunks: RetrievedChunk[] }> {
  const { query } = SearchKnowledgeArgs.parse(call.args);
  const started = Date.now();
  const embedding = await turn.deps.embed(query, turn.signal).catch(() => null);
  const chunks = await turn.deps.search(turn.site.id, query, embedding, SEARCH_RESULT_COUNT, turn.signal);
  turn.status.finishSearch(stepId, countArticles(chunks));
  turn.trace.addStep({
    kind: "tool",
    name: SEARCH_TOOL,
    started,
    input: { query },
    output: { chunkIds: chunks.map((chunk) => chunk.id) },
  });
  return { message: new ToolMessage({ tool_call_id: call.id ?? "", content: knowledgeBlock(chunks) }), chunks };
}

async function tools(state: State, config: RunnableConfig): Promise<Update> {
  const turn = turnOf(config);
  const calls = (state.messages.at(-1) as AIMessage).tool_calls ?? [];
  const searches = calls.filter((call) => call.name === SEARCH_TOOL);
  const stepId = (call: ToolCall) => `search-${state.searchCount + searches.indexOf(call) + 1}`;
  turn.status.startSearches(
    searches.map((call) => ({ id: stepId(call), query: SearchKnowledgeArgs.parse(call.args).query }))
  );

  // Every tool_use needs a tool_result; only searches run mid-turn, in parallel.
  const results = await Promise.all(
    calls.map((call) =>
      call.name === SEARCH_TOOL
        ? runSearch(turn, call, stepId(call))
        : {
            message: new ToolMessage({
              tool_call_id: call.id ?? "",
              content: "Not run: search first, then call this tool on its own.",
            }),
            chunks: [],
          }
    )
  );

  return {
    messages: results.map((result) => result.message),
    chunks: results.flatMap((result) => result.chunks),
    searchCount: state.searchCount + searches.length,
  };
}

async function respond(state: State, config: RunnableConfig): Promise<Update> {
  const turn = turnOf(config);
  turn.onFinalizing();
  turn.status.close();
  const answer = state.reply!;
  const reply = answer.reply.trim().slice(0, MAX_MESSAGE_LENGTH);
  const retrievedIds = state.chunks.map((chunk) => chunk.id);
  const valid = new Set(retrievedIds);
  // Saving runs alongside the last delta; only the `message` broadcast must follow it.
  const [message] = await Promise.all([
    turn.deps.insertReply({
      id: turn.streamer.streamId,
      conversationId: turn.conversationId,
      inReplyTo: turn.visitorMessageId,
      content: reply,
      metadata: {
        kind: "answer",
        risk_level: answer.risk_level,
        used_chunk_ids: answer.used_chunk_ids.filter((id) => valid.has(id)),
        retrieved_chunk_ids: retrievedIds,
        run_id: turn.runId,
      },
    }),
    turn.streamer.finish(),
  ]);
  if (!message) {
    // Another run already answered this visitor message.
    await turn.streamer.abort();
    return { outcome: "superseded" };
  }

  try {
    await turn.deps.broadcast(turn.conversationId, "message", message);
  } catch (error) {
    logger.error("agent.turn.broadcast_failed", error, { conversationId: turn.conversationId, runId: turn.runId });
  }
  return { outcome: "answered", replyMessage: message };
}

async function escalate(state: State, config: RunnableConfig): Promise<Update> {
  const turn = turnOf(config);
  turn.onFinalizing();
  turn.status.handoff();
  await turn.streamer.abort();
  const escalation = state.escalation!;
  const result = await turn.deps.escalate({
    conversationId: turn.conversationId,
    site: turn.site,
    reason: escalation.reason,
    summary: escalation.summary,
    reply: escalation.reply,
    metadata: {
      ...escalation.metadata,
      retrieved_chunk_ids: state.chunks.map((chunk) => chunk.id),
      run_id: turn.runId,
    },
  });
  return { outcome: result.escalated ? "escalated" : "skipped", handoffMessage: result.message ?? null };
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

export const agentGraph = new StateGraph(AgentState)
  .addNode("load_context", loadContext)
  .addNode("guard", guard)
  .addNode("retrieve", retrieve)
  .addNode("agent", agent)
  .addNode("tools", tools)
  .addNode("respond", respond)
  .addNode("escalate", escalate)
  .addEdge(START, "load_context")
  .addConditionalEdges("load_context", (state) => (state.outcome ? END : "guard"), ["guard", END])
  .addConditionalEdges("guard", (state) => (state.escalation ? "escalate" : "retrieve"), ["escalate", "retrieve"])
  .addEdge("retrieve", "agent")
  .addConditionalEdges(
    "agent",
    (state) => (state.escalation ? "escalate" : state.reply ? "respond" : "tools"),
    ["escalate", "respond", "tools"]
  )
  .addEdge("tools", "agent")
  .addEdge("respond", END)
  .addEdge("escalate", END)
  // No checkpointer: state lives for one turn; the messages table is the source of truth.
  .compile();
