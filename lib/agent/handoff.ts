import { type AgentDeps, createDefaultDeps } from "@/lib/agent/deps";
import { logger } from "@/lib/logger";
import type { WidgetMessage, WidgetSite } from "@/lib/types";

const WIDGET_HANDOFF_SUMMARY = "The AI assistant stopped responding to this conversation.";

export type WidgetHandoffResult =
  | { escalated: true; message: WidgetMessage | null }
  | { escalated: false; skipped: "not_found" | "not_ai" | "answered" | "already_escalated" };

/**
 * Called by the widget when its `/reply` request failed (server crash or a
 * hung turn). Hands the conversation to a human, but only if it is still in
 * AI mode and the visitor message has no AI reply yet. `escalateConversation`
 * is race-safe, so a duplicate call does nothing.
 */
export async function widgetHandoff(input: {
  conversationId: string;
  visitorMessageId: string;
  site: WidgetSite;
  deps?: AgentDeps;
}): Promise<WidgetHandoffResult> {
  const { conversationId, visitorMessageId, site } = input;
  const deps = input.deps ?? createDefaultDeps();

  const [visitor, mode, answered] = await Promise.all([
    deps.loadVisitorMessage(conversationId, visitorMessageId),
    deps.loadMode(conversationId),
    deps.hasReply(visitorMessageId),
  ]);
  if (!visitor) return { escalated: false, skipped: "not_found" };
  if (mode !== "ai") return { escalated: false, skipped: "not_ai" };
  if (answered) return { escalated: false, skipped: "answered" };

  const [result] = await Promise.all([
    deps.escalate({
      conversationId,
      site,
      reason: "agent_error",
      summary: WIDGET_HANDOFF_SUMMARY,
      metadata: { source: "widget", visitor_message_id: visitorMessageId },
    }),
    deps
      .failRunningRun(visitorMessageId, "Handed off by the widget")
      .catch((error) => logger.error("agent.handoff.run_update_failed", error, { conversationId })),
  ]);

  logger.info("agent.handoff.widget", { conversationId, escalated: result.escalated });
  return result.escalated
    ? { escalated: true, message: result.message ?? null }
    : { escalated: false, skipped: "already_escalated" };
}
