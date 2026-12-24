/**
 * In-memory fakes for the agent graph: a scripted chat model and an
 * `AgentDeps` backed by plain arrays. Used by the vitest suites (and later by
 * the offline eval runner). Never imported by production code.
 */
import { setTimeout as wait } from "node:timers/promises";

import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";

import type { AgentDeps, AgentRunUpdate, AgentStepRecord, EscalateInput, StoredMessage } from "@/lib/agent/deps";
import type { AgentChatModel } from "@/lib/agent/model";
import type { RetrievedChunk } from "@/lib/knowledge/retrieve";
import type { ConversationEvent } from "@/lib/realtime";
import type { ConversationMode, WidgetMessage, WidgetSite } from "@/lib/types";

export type ScriptStep =
  | {
      tool: string;
      args: Record<string, unknown>;
      /** Wait before the first chunk. */
      delayMs?: number;
      /** Wait between chunks. */
      chunkDelayMs?: number;
      /** Characters of JSON per chunk. */
      pieceSize?: number;
      /** Throw after this many argument chunks. */
      errorAfterChunks?: number;
      /** Extra tool calls in the same message. */
      extraCalls?: { tool: string; args: Record<string, unknown> }[];
    }
  | { text: string }
  | { error: Error & { status?: number } };

function chunk(fields: ConstructorParameters<typeof AIMessageChunk>[0]): ChatGenerationChunk {
  return new ChatGenerationChunk({ text: "", message: new AIMessageChunk(fields) });
}

/** Streams scripted tool calls the way ChatAnthropic does: name first, then argument JSON in pieces. */
export class ScriptedChatModel extends BaseChatModel {
  calls = 0;
  readonly inputs: BaseMessage[][] = [];

  constructor(private readonly script: ScriptStep[]) {
    super({});
  }

  _llmType(): string {
    return "scripted";
  }

  async _generate(): Promise<ChatResult> {
    throw new Error("ScriptedChatModel only streams");
  }

  async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"]
  ): AsyncGenerator<ChatGenerationChunk> {
    this.inputs.push(messages);
    const step = this.script[Math.min(this.calls, this.script.length - 1)];
    this.calls += 1;
    const signal = options.signal;

    if ("error" in step) throw step.error;
    if ("text" in step) {
      yield chunk({ content: step.text, usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } });
      return;
    }

    if (step.delayMs) await wait(step.delayMs, undefined, { signal });
    const calls = [{ tool: step.tool, args: step.args }, ...(step.extraCalls ?? [])];
    for (const [index, call] of calls.entries()) {
      yield chunk({ content: "", tool_call_chunks: [{ id: `call_${this.calls}_${index}`, index, name: call.tool, args: "" }] });
      const json = JSON.stringify(call.args);
      const size = step.pieceSize ?? 8;
      let sent = 0;
      for (let offset = 0; offset < json.length; offset += size) {
        if (step.chunkDelayMs) await wait(step.chunkDelayMs, undefined, { signal });
        if (step.errorAfterChunks !== undefined && sent >= step.errorAfterChunks) {
          throw Object.assign(new Error("stream broke"), { status: 500 });
        }
        yield chunk({ content: "", tool_call_chunks: [{ index, args: json.slice(offset, offset + size) }] });
        sent += 1;
      }
    }
    yield chunk({
      content: "",
      usage_metadata: {
        input_tokens: 100,
        output_tokens: 20,
        total_tokens: 120,
        input_token_details: { cache_read: 80, cache_creation: 0 },
      },
      response_metadata: { usage: { cost: 0.001 } },
    });
  }
}

export const testSite: WidgetSite = {
  id: "site-1",
  name: "Acme",
  primary_color: "#000000",
  welcome_message: "Hi",
  allowed_domains: [],
  slack_connection: { id: "connection-1", bot_token: "token" },
  slack_channel_id: "C1",
  ai_agent_enabled: true,
  ai_agent_instructions: "",
};

export const testChunks: RetrievedChunk[] = [
  {
    id: "chunk-1",
    sourceId: "source-1",
    sourceTitle: "Help Center",
    sourceUpdatedAt: "2026-10-30T12:00:00Z",
    pageUrl: "https://acme.com/help",
    title: "Shipping",
    content: "Shipping takes 3-5 business days.",
  },
];

export type FakeWorld = {
  mode: ConversationMode;
  history: StoredMessage[];
  broadcasts: { event: ConversationEvent; payload: Record<string, unknown> }[];
  escalations: EscalateInput[];
  replies: { id: string; inReplyTo: string; content: string; metadata: Record<string, unknown> }[];
  searches: { query: string; count: number }[];
  runs: Map<string, { runId: string; update?: AgentRunUpdate; failed?: string }>;
  steps: AgentStepRecord[];
  /** Called before each mode read, so a test can flip the mode mid-turn. */
  onLoadMode?: (calls: number) => ConversationMode | void;
  modeReads: number;
};

export function createFakeDeps(options: {
  script: ScriptStep[];
  visitorContent?: string;
  history?: StoredMessage[];
  mode?: ConversationMode;
  preRetrieved?: RetrievedChunk[];
  searchResults?: RetrievedChunk[];
}): { deps: AgentDeps; world: FakeWorld; model: ScriptedChatModel } {
  const content = options.visitorContent ?? "How long does shipping take?";
  const model = new ScriptedChatModel(options.script);
  const world: FakeWorld = {
    mode: options.mode ?? "ai",
    history: options.history ?? [{ id: "visitor-1", sender_type: "visitor", content }],
    broadcasts: [],
    escalations: [],
    replies: [],
    searches: [],
    runs: new Map(),
    steps: [],
    modeReads: 0,
  };

  const deps: AgentDeps = {
    model: model as unknown as AgentChatModel,
    modelName: "test-model",
    async loadVisitorMessage(_conversationId, messageId) {
      const message = world.history.find((item) => item.id === messageId && item.sender_type === "visitor");
      return message ? { id: message.id, content: message.content } : null;
    },
    async loadMode() {
      world.modeReads += 1;
      const next = world.onLoadMode?.(world.modeReads);
      if (next) world.mode = next;
      return world.mode;
    },
    async loadHistory(_conversationId, limit) {
      return world.history.slice(-limit);
    },
    async embed() {
      return null;
    },
    async search(_siteId, query, _embedding, count) {
      world.searches.push({ query, count });
      return world.searches.length === 1 ? (options.preRetrieved ?? testChunks) : (options.searchResults ?? []);
    },
    async broadcast(_conversationId, event, payload) {
      world.broadcasts.push({ event, payload });
    },
    async insertReply({ id, inReplyTo, content: text, metadata }) {
      if (world.replies.some((reply) => reply.inReplyTo === inReplyTo)) return null;
      world.replies.push({ id, inReplyTo, content: text, metadata });
      const message: WidgetMessage = { id, senderType: "ai", content: text, createdAt: new Date().toISOString() };
      return message;
    },
    async hasReply(visitorMessageId) {
      return world.replies.some((reply) => reply.inReplyTo === visitorMessageId);
    },
    async escalate(input) {
      world.escalations.push(input);
      if (world.mode !== "ai") return { escalated: false };
      world.mode = "human";
      return { escalated: true };
    },
    async claimRun({ visitorMessageId }) {
      if (world.runs.has(visitorMessageId)) return null;
      const runId = `run-${world.runs.size + 1}`;
      world.runs.set(visitorMessageId, { runId });
      return runId;
    },
    async finishRun(runId, update) {
      for (const run of world.runs.values()) if (run.runId === runId) run.update = update;
    },
    async failRunningRun(visitorMessageId, error) {
      const run = world.runs.get(visitorMessageId);
      if (run && !run.update) run.failed = error;
    },
    async insertSteps(_runId, steps) {
      world.steps.push(...steps);
    },
  };

  return { deps, world, model };
}

export function eventsOf(world: FakeWorld, event: ConversationEvent) {
  return world.broadcasts.filter((item) => item.event === event).map((item) => item.payload);
}
