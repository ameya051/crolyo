import { activeFault, withModelFault } from "@/lib/agent/faults";
import { type AgentChatModel, getAgentModel } from "@/lib/agent/model";
import type { HistoryMessage } from "@/lib/agent/prompt";
import { type EscalateInput, type EscalateResult, escalateConversation } from "@/lib/escalation";
import { embedQuery, type QueryEmbedding } from "@/lib/knowledge/embed-query";
import { type RetrievedChunk, retrieveContext } from "@/lib/knowledge/retrieve";
import { broadcastConversationEvent, type ConversationEvent } from "@/lib/realtime";
import { agentModel } from "@/lib/openrouter";
import { createAdminClient as admin } from "@/lib/supabase/admin";
import type {
  AgentRunOutcome,
  AgentRunStatus,
  AgentStepKind,
  ConversationMode,
  EscalationReason,
  WidgetMessage,
} from "@/lib/types";
import { toWidgetMessage, WIDGET_MESSAGE_COLUMNS } from "@/lib/widget";

export type StoredMessage = HistoryMessage & { id: string };

export type AgentStepRecord = {
  kind: AgentStepKind;
  name: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  error?: string | null;
  input?: unknown;
  output?: unknown;
};

export type AgentRunUpdate = {
  status: AgentRunStatus;
  outcome?: AgentRunOutcome | null;
  reason?: EscalationReason | null;
  finishedAt: string;
  latencyMs: number;
  ttftMs: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  llmCalls: number;
  retryCount: number;
  searchCount: number;
  error?: string | null;
  reply?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type { EscalateInput };

/** The turn's budget for embedding a query; past it, search runs full-text only. */
const EMBED_TIMEOUT_MS = 2_000;

/**
 * Everything the turn touches outside its own memory. The default
 * implementation talks to Supabase, Realtime, Slack and OpenRouter; tests and
 * the offline eval runner pass in-memory fakes.
 */
export interface AgentDeps {
  model: AgentChatModel;
  modelName: string;
  loadVisitorMessage(conversationId: string, messageId: string): Promise<{ id: string; content: string } | null>;
  loadMode(conversationId: string): Promise<ConversationMode | null>;
  loadHistory(conversationId: string, limit: number): Promise<StoredMessage[]>;
  embed(text: string, signal?: AbortSignal): Promise<QueryEmbedding | null>;
  search(
    siteId: string,
    query: string,
    embedding: QueryEmbedding | null,
    count: number,
    signal?: AbortSignal
  ): Promise<RetrievedChunk[]>;
  broadcast(conversationId: string, event: ConversationEvent, payload: Record<string, unknown>): Promise<void>;
  /** Inserts the AI reply. Returns null if this visitor message already has a reply. */
  insertReply(input: {
    id: string;
    conversationId: string;
    inReplyTo: string;
    content: string;
    metadata: Record<string, unknown>;
  }): Promise<WidgetMessage | null>;
  hasReply(visitorMessageId: string): Promise<boolean>;
  escalate(input: EscalateInput): Promise<EscalateResult>;
  /** Claims the turn for a visitor message. Returns null if a run already exists. */
  claimRun(input: {
    visitorMessageId: string;
    conversationId: string;
    siteId: string;
    model: string;
  }): Promise<string | null>;
  finishRun(runId: string, update: AgentRunUpdate): Promise<void>;
  /** Marks a still-running run as failed (used by the widget handoff). */
  failRunningRun(visitorMessageId: string, error: string): Promise<void>;
  insertSteps(runId: string, steps: AgentStepRecord[]): Promise<void>;
}

const UNIQUE_VIOLATION = "23505";

/** Production deps. Build one per turn: the fault-injecting model wrapper is per turn. */
export function createDefaultDeps(): AgentDeps {
  let model: AgentChatModel | null = null;
  return {
    // Created on first use, so building deps never needs the API key.
    get model() {
      model ??= withModelFault(getAgentModel(), activeFault());
      return model;
    },
    modelName: agentModel(),

    async loadVisitorMessage(conversationId, messageId) {
      const { data, error } = await admin()
        .from("messages")
        .select("id, content")
        .eq("id", messageId)
        .eq("conversation_id", conversationId)
        .eq("sender_type", "visitor")
        .maybeSingle();
      if (error) throw error;
      return data as { id: string; content: string } | null;
    },

    async loadMode(conversationId) {
      const { data, error } = await admin().from("conversations").select("mode").eq("id", conversationId).maybeSingle();
      if (error) throw error;
      return (data?.mode as ConversationMode | undefined) ?? null;
    },

    async loadHistory(conversationId, limit) {
      const { data, error } = await admin()
        .from("messages")
        .select("id, sender_type, content")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data ?? []) as StoredMessage[]).reverse();
    },

    embed: (text, signal) => embedQuery(text, { timeoutMs: EMBED_TIMEOUT_MS, signal }),

    search: retrieveContext,

    broadcast: (conversationId, event, payload) => broadcastConversationEvent(conversationId, event, payload),

    async insertReply({ id, conversationId, inReplyTo, content, metadata }) {
      const { data, error } = await admin()
        .from("messages")
        .insert({ id, conversation_id: conversationId, sender_type: "ai", content, metadata, in_reply_to: inReplyTo })
        .select(WIDGET_MESSAGE_COLUMNS)
        .single();
      if (error?.code === UNIQUE_VIOLATION) return null;
      if (error || !data) throw error ?? new Error("Could not save the AI reply");
      return toWidgetMessage(data);
    },

    async hasReply(visitorMessageId) {
      const { count, error } = await admin()
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("in_reply_to", visitorMessageId);
      if (error) throw error;
      return (count ?? 0) > 0;
    },

    escalate: (input) => escalateConversation(input),

    async claimRun({ visitorMessageId, conversationId, siteId, model }) {
      const { data, error } = await admin()
        .from("agent_runs")
        .insert({ visitor_message_id: visitorMessageId, conversation_id: conversationId, site_id: siteId, model })
        .select("id")
        .single();
      if (error?.code === UNIQUE_VIOLATION) return null;
      if (error || !data) throw error ?? new Error("Could not create the agent run");
      return data.id as string;
    },

    async finishRun(runId, update) {
      const { error } = await admin()
        .from("agent_runs")
        .update({
          status: update.status,
          outcome: update.outcome ?? null,
          reason: update.reason ?? null,
          finished_at: update.finishedAt,
          latency_ms: update.latencyMs,
          ttft_ms: update.ttftMs,
          input_tokens: update.inputTokens,
          output_tokens: update.outputTokens,
          cache_read_tokens: update.cacheReadTokens,
          cache_write_tokens: update.cacheWriteTokens,
          cost_usd: update.costUsd,
          llm_calls: update.llmCalls,
          retry_count: update.retryCount,
          search_count: update.searchCount,
          error: update.error ?? null,
          reply: update.reply ?? null,
          metadata: update.metadata ?? null,
        })
        .eq("id", runId);
      if (error) throw error;
    },

    async failRunningRun(visitorMessageId, message) {
      const { error } = await admin()
        .from("agent_runs")
        .update({ status: "failed", outcome: "escalated", reason: "agent_error", error: message, finished_at: new Date().toISOString() })
        .eq("visitor_message_id", visitorMessageId)
        .eq("status", "running");
      if (error) throw error;
    },

    async insertSteps(runId, steps) {
      if (steps.length === 0) return;
      const { error } = await admin()
        .from("agent_steps")
        .insert(
          steps.map((step) => ({
            run_id: runId,
            kind: step.kind,
            name: step.name,
            started_at: step.startedAt,
            ended_at: step.endedAt,
            duration_ms: step.durationMs,
            input_tokens: step.inputTokens ?? null,
            output_tokens: step.outputTokens ?? null,
            error: step.error ?? null,
            input: step.input ?? null,
            output: step.output ?? null,
          }))
        );
      if (error) throw error;
    },
  };
}
