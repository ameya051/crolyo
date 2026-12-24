import { postSlackMessage } from "@/lib/api/slackApi";
import { claimSlackThread, conversationThread, ensureSlackThread } from "@/lib/escalation";
import { logger } from "@/lib/logger";
import { broadcastConversationMessage } from "@/lib/realtime";
import { createAdminClient } from "@/lib/supabase/admin";
import type { WidgetConversation, WidgetSite } from "@/lib/types";
import {
  getRequestOrigin,
  MAX_MESSAGE_LENGTH,
  requireWidgetSession,
  toWidgetMessage,
  WIDGET_MESSAGE_COLUMNS,
  WidgetRequestError,
  widgetError,
  widgetJson,
  widgetPreflight,
} from "@/lib/widget";

export const runtime = "nodejs";

const MAX_MESSAGES_PER_MINUTE = 10;

export async function GET(request: Request) {
  const requestOrigin = getRequestOrigin(request);
  try {
    const { conversation, origin } = await requireWidgetSession(request);
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("messages")
      .select(WIDGET_MESSAGE_COLUMNS)
      .eq("conversation_id", conversation.id)
      .order("created_at", { ascending: true });

    if (error) throw error;
    return widgetJson({ messages: (data ?? []).map(toWidgetMessage) }, 200, origin);
  } catch (error) {
    logger.warn("widget.messages.list.rejected", { reason: error instanceof Error ? error.message : "unknown" });
    return widgetError(error, requestOrigin);
  }
}

/** Human mode: relay the visitor's message into the conversation's Slack thread. */
async function relayToSlack(conversation: WidgetConversation, site: WidgetSite, content: string): Promise<string> {
  let thread = conversationThread(conversation);

  if (!thread) {
    const admin = createAdminClient();
    const { count, error } = await admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", conversation.id);
    if (error) throw error;

    if ((count ?? 0) === 0) {
      // First message of a human-mode chat: it becomes the thread root.
      const claim = await claimSlackThread(
        conversation.id,
        site,
        `New visitor chat from ${site.name}\n\n${content}`
      );
      if (claim.created) return claim.thread.threadTs;
      thread = claim.thread;
    } else {
      // Earlier messages exist (an AI conversation that was handed off, a handoff
      // whose Slack post failed, or a thread whose workspace was removed): open
      // the thread with the transcript.
      thread = await ensureSlackThread(conversation, site);
    }
  }

  const reply = await postSlackMessage(thread.token, {
    channel: thread.channel,
    text: content,
    threadTs: thread.threadTs,
  });
  return reply.ts!;
}

export async function POST(request: Request) {
  const requestOrigin = getRequestOrigin(request);
  try {
    const { conversation, site, origin } = await requireWidgetSession(request);
    const body = (await request.json()) as { content?: unknown };
    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!content || content.length > MAX_MESSAGE_LENGTH) {
      throw new WidgetRequestError(400, `Messages must be between 1 and ${MAX_MESSAGE_LENGTH} characters.`);
    }

    // An open thread keeps working while the owner picks a channel in a new workspace.
    if (!site.slack_connection || !(site.slack_channel_id || conversationThread(conversation))) {
      throw new WidgetRequestError(409, "Slack is not connected for this site.");
    }

    const admin = createAdminClient();
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const { count, error: countError } = await admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", conversation.id)
      .eq("sender_type", "visitor")
      .gte("created_at", oneMinuteAgo);
    if (countError) throw countError;
    if ((count ?? 0) >= MAX_MESSAGES_PER_MINUTE) {
      throw new WidgetRequestError(429, "Please wait a moment before sending another message.");
    }

    // The AI handles the conversation until it escalates; if the owner turns
    // the agent off mid-conversation, the next message goes to Slack.
    const useAgent = conversation.mode === "ai" && site.ai_agent_enabled;
    if (conversation.mode === "ai" && !site.ai_agent_enabled) {
      const { error: modeError } = await admin
        .from("conversations")
        .update({ mode: "human", updated_at: new Date().toISOString() })
        .eq("id", conversation.id);
      if (modeError) throw modeError;
    }

    const slackTs = useAgent ? null : await relayToSlack(conversation, site, content);

    const { data: message, error: insertError } = await admin
      .from("messages")
      .insert({
        conversation_id: conversation.id,
        sender_type: "visitor",
        content,
        slack_ts: slackTs,
      })
      .select(WIDGET_MESSAGE_COLUMNS)
      .single();
    if (insertError || !message) throw insertError ?? new Error("Could not save the message");

    const widgetMessage = toWidgetMessage(message);
    try {
      await broadcastConversationMessage(conversation.id, widgetMessage);
    } catch (broadcastError) {
      logger.error("widget.messages.broadcast_failed", broadcastError, { conversationId: conversation.id });
    }

    // With the agent on, the widget runs the turn by calling /api/widget/reply.
    return widgetJson({ message: widgetMessage, awaitingReply: useAgent }, 201, origin);
  } catch (error) {
    logger.error("widget.messages.send.failed", error);
    return widgetError(error, requestOrigin);
  }
}

export function OPTIONS(request: Request) {
  return widgetPreflight(request);
}
