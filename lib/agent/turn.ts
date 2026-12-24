import { randomUUID } from "node:crypto";

import { GraphRecursionError } from "@langchain/langgraph";

import { type AgentDeps, type AgentRunUpdate, createDefaultDeps } from "@/lib/agent/deps";
import { HandedOffError, SearchLimitError, TurnTimeoutError } from "@/lib/agent/errors";
import { activeFault, InjectedCrash } from "@/lib/agent/faults";
import { agentGraph, DEFAULT_LIMITS, RECURSION_LIMIT, type TurnContext, type TurnLimits } from "@/lib/agent/graph";
import { detectHumanRequest } from "@/lib/agent/guards";
import { StatusReporter } from "@/lib/agent/status";
import { ReplyStreamer } from "@/lib/agent/stream";
import { TraceCallbackHandler } from "@/lib/agent/tracing";
import { logger } from "@/lib/logger";
import type { AgentRunOutcome, AgentRunStatus, EscalationReason, WidgetMessage, WidgetSite } from "@/lib/types";

export type TurnOutcome = AgentRunOutcome | "duplicate" | "not_found";

export type TurnResult = {
  outcome: TurnOutcome;
  runId: string | null;
  reason?: EscalationReason | null;
  /** The AI message the turn saved (answer or handoff), so the caller needn't wait for its broadcast. */
  message?: WidgetMessage | null;
};

const AGENT_ERROR_SUMMARY = "The AI assistant hit an error answering this conversation.";

/** Why a turn failed, for logs and the run record. */
function failureCause(error: unknown): string {
  if (error instanceof TurnTimeoutError) return error.cause_ === "first_text" ? "turn_timeout" : "total_timeout";
  if (error instanceof SearchLimitError) return "search_limit";
  if (error instanceof GraphRecursionError) return "recursion_limit";
  if (error instanceof Error) return error.name || "error";
  return "error";
}

/**
 * Runs one AI turn for a visitor message and resolves when it has finished.
 *
 * - One turn per visitor message: the `agent_runs` row is claimed first, and a
 *   second call for the same message returns `duplicate` without running.
 * - Never silent: every failure ends in a human handoff (`agent_error`),
 *   after dropping any draft bubble. The only exceptions are a conversation
 *   that already left AI mode, and the dev-only `crash` / `hang` faults,
 *   which simulate the function dying so the widget's own handoff is tested.
 * - Timeouts: if no reply text has started within `firstTextTimeoutMs` (and
 *   the model hasn't chosen to escalate) the turn hands off; the whole turn,
 *   streaming included, is capped at `totalTimeoutMs`.
 */
export async function runTurn(input: {
  conversationId: string;
  visitorMessageId: string;
  site: WidgetSite;
  deps?: AgentDeps;
  limits?: Partial<TurnLimits>;
}): Promise<TurnResult> {
  const { conversationId, visitorMessageId, site } = input;
  const deps = input.deps ?? createDefaultDeps();
  const limits: TurnLimits = { ...DEFAULT_LIMITS, ...input.limits };
  const startedAt = Date.now();
  const fault = activeFault();

  const visitor = await deps.loadVisitorMessage(conversationId, visitorMessageId);
  if (!visitor) return { outcome: "not_found", runId: null };

  // Start embedding now so it overlaps the run claim and history load. A
  // message the guard will escalate needs no retrieval.
  const embedding = detectHumanRequest(visitor.content)
    ? Promise.resolve(null)
    : deps.embed(visitor.content).catch(() => null);
  const runId = await deps.claimRun({ visitorMessageId, conversationId, siteId: site.id, model: deps.modelName });
  if (!runId) {
    logger.info("agent.turn.duplicate", { conversationId, visitorMessageId });
    return { outcome: "duplicate", runId: null };
  }

  // Not awaited: the sending tab shows typing already; this is for other tabs.
  deps
    .broadcast(conversationId, "typing", { at: new Date().toISOString() })
    .catch((error) =>
      logger.warn("agent.turn.typing_broadcast_failed", { runId, reason: error instanceof Error ? error.message : "unknown" })
    );

  if (fault === "hang") await new Promise<never>(() => undefined);
  if (fault === "crash") throw new InjectedCrash();

  const controller = new AbortController();
  const firstTextTimer = setTimeout(
    () => controller.abort(new TurnTimeoutError("first_text", limits.firstTextTimeoutMs)),
    limits.firstTextTimeoutMs
  );
  const totalTimer = setTimeout(
    () => controller.abort(new TurnTimeoutError("total", limits.totalTimeoutMs)),
    limits.totalTimeoutMs
  );
  const clearFirstText = () => clearTimeout(firstTextTimer);
  const clearTotal = () => clearTimeout(totalTimer);

  const trace = new TraceCallbackHandler();
  const streamer = new ReplyStreamer({
    streamId: randomUUID(),
    send: (event, payload) => deps.broadcast(conversationId, event, payload),
    flushMs: limits.flushMs,
  });
  const statusReporter = new StatusReporter(streamer.streamId, (payload) =>
    deps.broadcast(conversationId, "status", payload)
  );
  const turn: TurnContext = {
    deps,
    site,
    conversationId,
    visitorMessageId,
    visitorContent: visitor.content,
    runId,
    embedding,
    streamer,
    status: statusReporter,
    signal: controller.signal,
    limits,
    trace,
    metrics: {
      llmCalls: 0,
      retryCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
    },
    onFirstText: clearFirstText,
    onFinalizing: () => {
      clearFirstText();
      clearTotal();
    },
  };

  let status: AgentRunStatus = "completed";
  let outcome: AgentRunOutcome | null = null;
  let reason: EscalationReason | null = null;
  let errorMessage: string | null = null;
  let reply: string | null = null;
  let message: WidgetMessage | null = null;
  let searchCount = 0;
  const metadata: Record<string, unknown> = {};
  if (fault) metadata.fault = fault;
  // Rethrown after the run is recorded, so /reply answers 5xx and the widget calls /handoff.
  let escalationFailure: unknown = null;

  try {
    const final = await agentGraph.invoke(
      {},
      {
        configurable: { turn },
        recursionLimit: RECURSION_LIMIT,
        signal: controller.signal,
        callbacks: [trace],
        runName: "agent_turn",
      }
    );
    outcome = final.outcome;
    reason = final.escalation?.reason ?? null;
    reply = final.replyMessage?.content ?? final.escalation?.reply ?? null;
    message = final.replyMessage ?? final.handoffMessage ?? null;
    searchCount = final.searchCount;
    if (final.escalation?.metadata?.source) metadata.escalationSource = final.escalation.metadata.source;
  } catch (caught) {
    // A timeout aborts the graph; report the timeout rather than the abort error.
    const error = controller.signal.aborted ? controller.signal.reason : caught;
    if (error instanceof InjectedCrash) throw error;

    if (error instanceof HandedOffError) {
      outcome = "skipped";
      metadata.handedOff = true;
    } else {
      const cause = failureCause(error);
      status = "failed";
      reason = "agent_error";
      errorMessage = error instanceof Error ? error.message : String(error);
      metadata.cause = cause;
      logger.error("agent.turn.failed", error, { conversationId, runId, cause });

      statusReporter.handoff();
      await streamer.abort();
      try {
        const result = await deps.escalate({
          conversationId,
          site,
          reason: "agent_error",
          summary: AGENT_ERROR_SUMMARY,
          metadata: { cause, run_id: runId },
        });
        outcome = result.escalated ? "escalated" : "skipped";
        message = result.message ?? null;
      } catch (escalationError) {
        logger.error("agent.turn.escalation_failed", escalationError, { conversationId, runId });
        escalationFailure = escalationError;
      }
    }
  } finally {
    clearFirstText();
    clearTotal();
    statusReporter.close();
    await streamer.finish();
  }

  const finishedAt = Date.now();
  const nodeTimings = Object.fromEntries(
    trace.steps.filter((step) => step.kind === "node").map((step) => [step.name, step.durationMs])
  );
  const update: AgentRunUpdate = {
    ...turn.metrics,
    status,
    outcome,
    reason,
    finishedAt: new Date(finishedAt).toISOString(),
    latencyMs: finishedAt - startedAt,
    ttftMs: streamer.startedAt ? streamer.startedAt - startedAt : null,
    searchCount,
    error: errorMessage,
    reply,
    metadata,
  };

  logger.info("agent.turn.completed", {
    runId,
    conversationId,
    status,
    outcome,
    reason,
    ttftMs: update.ttftMs,
    latencyMs: update.latencyMs,
    retryCount: update.retryCount,
    searchCount,
    llmCalls: update.llmCalls,
    nodeTimings,
  });

  await Promise.all([
    deps.finishRun(runId, update).catch((error) => logger.error("agent.run.finish_failed", error, { runId })),
    deps.insertSteps(runId, trace.steps).catch((error) => logger.error("agent.run.steps_failed", error, { runId })),
  ]);
  if (escalationFailure) throw escalationFailure;

  return { outcome: outcome ?? "skipped", runId, reason, message };
}
