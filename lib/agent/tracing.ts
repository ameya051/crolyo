import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { BaseMessage } from "@langchain/core/messages";
import type { LLMResult } from "@langchain/core/outputs";
import type { ChainValues } from "@langchain/core/utils/types";

import type { AgentStepRecord } from "@/lib/agent/deps";
import type { AgentStepKind } from "@/lib/types";

const MAX_STRING = 4000;
const MAX_DEPTH = 6;

/** Keeps trace content bounded: long strings are cut, deep objects truncated. */
function compactForTrace(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => compactForTrace(item, depth + 1));
  const record = value as Record<string, unknown>;
  if (typeof (record as { toDict?: unknown }).toDict === "function" || "lc_serializable" in record) {
    return compactForTrace(serializeMessage(record as unknown as BaseMessage), depth + 1);
  }
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, compactForTrace(item, depth + 1)]));
}

function serializeMessage(message: BaseMessage): Record<string, unknown> {
  const base: Record<string, unknown> = {
    role: typeof message.getType === "function" ? message.getType() : "unknown",
    content: message.content,
  };
  const toolCalls = (message as { tool_calls?: unknown[] }).tool_calls;
  if (toolCalls?.length) base.tool_calls = toolCalls;
  const toolCallId = (message as { tool_call_id?: string }).tool_call_id;
  if (toolCallId) base.tool_call_id = toolCallId;
  return base;
}

type OpenStep = { kind: AgentStepKind; name: string; started: number; input: unknown };

/**
 * Records graph nodes and LLM calls as `agent_steps`. Steps are buffered in
 * memory and written once at the end of the turn, so tracing never adds a
 * database round trip to the visitor's wait. Tool steps are added by the
 * tools node with `addStep`.
 */
export class TraceCallbackHandler extends BaseCallbackHandler {
  name = "crolyo_agent_trace";
  readonly steps: AgentStepRecord[] = [];
  private readonly open = new Map<string, OpenStep>();

  constructor() {
    super();
    // Never let a tracing bug fail a turn.
    this.raiseError = false;
  }

  /** Records a step that ends now. */
  addStep(step: { kind: AgentStepKind; name: string; started: number; input: unknown; output: unknown }): void {
    this.push(step, step.output, null);
  }

  override handleChainStart(
    _chain: unknown,
    inputs: ChainValues,
    runId: string,
    _parentRunId?: string,
    tags?: string[],
    metadata?: Record<string, unknown>
  ): void {
    // A node's own run is tagged "graph:step:N"; its inner runnables and the
    // edge routers carry the same langgraph_node metadata without that tag.
    const node = metadata?.langgraph_node;
    if (typeof node !== "string" || node.startsWith("__")) return;
    if (!tags?.some((tag) => tag.startsWith("graph:step:"))) return;
    this.open.set(runId, { kind: "node", name: node, started: Date.now(), input: summarizeState(inputs) });
  }

  override handleChainEnd(outputs: ChainValues, runId: string): void {
    this.close(runId, summarizeState(outputs), null);
  }

  override handleChainError(error: Error, runId: string): void {
    this.close(runId, null, error.message);
  }

  override handleChatModelStart(
    _llm: unknown,
    messages: BaseMessage[][],
    runId: string,
    _parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    _tags?: string[],
    _metadata?: Record<string, unknown>,
    runName?: string
  ): void {
    this.open.set(runId, {
      kind: "llm",
      name: runName ?? "chat_model",
      started: Date.now(),
      input: (messages[0] ?? []).map(serializeMessage),
    });
  }

  override handleLLMEnd(output: LLMResult, runId: string): void {
    const generation = output.generations?.[0]?.[0] as { message?: BaseMessage } | undefined;
    const message = generation?.message as (BaseMessage & { usage_metadata?: { input_tokens?: number; output_tokens?: number } }) | undefined;
    const usage = message?.usage_metadata;
    this.close(runId, message ? serializeMessage(message) : null, null, usage?.input_tokens, usage?.output_tokens);
  }

  override handleLLMError(error: Error, runId: string): void {
    this.close(runId, null, error.message);
  }

  private close(runId: string, output: unknown, error: string | null, inputTokens?: number, outputTokens?: number) {
    const open = this.open.get(runId);
    if (!open) return;
    this.open.delete(runId);
    this.push(open, output, error, inputTokens, outputTokens);
  }

  private push(open: OpenStep, output: unknown, error: string | null, inputTokens?: number, outputTokens?: number) {
    const ended = Date.now();
    this.steps.push({
      kind: open.kind,
      name: open.name,
      startedAt: new Date(open.started).toISOString(),
      endedAt: new Date(ended).toISOString(),
      durationMs: ended - open.started,
      inputTokens: inputTokens ?? null,
      outputTokens: outputTokens ?? null,
      error,
      input: compactForTrace(open.input),
      output: compactForTrace(output),
    });
  }
}

/** Node inputs/outputs carry the whole message list; record only the scalar parts. */
function summarizeState(values: ChainValues | undefined): unknown {
  if (!values || typeof values !== "object") return values ?? null;
  const summary: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === "messages" && Array.isArray(value)) summary.messageCount = value.length;
    else if (key === "history" && Array.isArray(value)) summary.historyCount = value.length;
    else if (key === "chunks" && Array.isArray(value)) summary.chunkIds = value.map((chunk: { id?: string }) => chunk.id);
    else summary[key] = value;
  }
  return summary;
}
