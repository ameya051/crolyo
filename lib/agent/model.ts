import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseLanguageModelInput } from "@langchain/core/language_models/base";
import type { AIMessageChunk } from "@langchain/core/messages";
import type { Runnable, RunnableConfig } from "@langchain/core/runnables";

import { AGENT_TOOLS } from "@/lib/agent/tools";
import { agentModel, OPENROUTER_API_BASE, openRouterApiKey } from "@/lib/openrouter";

/** A chat model with the agent tools already bound. Tests pass a scripted fake. */
export type AgentChatModel = Runnable<BaseLanguageModelInput, AIMessageChunk, RunnableConfig>;

let cached: { key: string; model: AgentChatModel } | null = null;

/**
 * Claude through OpenRouter's Anthropic-compatible Messages endpoint. Created
 * once per instance so warm functions reuse the HTTP connection.
 *
 * OpenRouter authenticates with a Bearer token. The Anthropic SDK also sends
 * the key as `x-api-key`, which OpenRouter ignores.
 *
 * `tool_choice` stays "auto": OpenRouter rejects "any" for this model, so the
 * system prompt requires the turn to end with a tool call, and a plain-text
 * answer is treated as a malformed response.
 */
export function getAgentModel(): AgentChatModel {
  const apiKey = openRouterApiKey();
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not configured");
  const modelName = agentModel();
  const key = `${modelName}:${apiKey.slice(-6)}`;
  if (cached?.key === key) return cached.model;

  const chat = new ChatAnthropic({
    model: modelName,
    anthropicApiUrl: OPENROUTER_API_BASE,
    apiKey,
    clientOptions: {
      defaultHeaders: { Authorization: `Bearer ${apiKey}` },
      timeout: 30_000,
    },
    // The SDK retries connection errors once; the turn retries timeouts,
    // 429/5xx and malformed tool calls itself.
    maxRetries: 1,
    maxTokens: 1500,
    streaming: true,
    outputConfig: { effort: "low" },
  });
  const model = chat.bindTools(AGENT_TOOLS, { tool_choice: "auto" }) as AgentChatModel;
  cached = { key, model };
  return model;
}
