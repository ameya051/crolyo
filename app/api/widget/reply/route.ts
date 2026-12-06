import { after } from "next/server";

import { runTurn } from "@/lib/agent/turn";
import { logger } from "@/lib/logger";
import {
  getRequestOrigin,
  readVisitorMessageId,
  requireWidgetSession,
  WidgetRequestError,
  widgetError,
  widgetJson,
  widgetPreflight,
} from "@/lib/widget";

export const runtime = "nodejs";
// Vercel's kill ceiling, not the visitor's wait: the turn hands off after 10s
// without reply text and caps streaming at 30s. The rest covers the Slack
// escalation post and work scheduled in after().
export const maxDuration = 60;

/**
 * Runs the AI turn for a visitor message and stays open until it finishes.
 * The reply streams to the widget over Realtime; this response carries the
 * outcome and the saved message, in case its broadcast was missed. A 5xx (or a dropped connection) tells the widget to call
 * /api/widget/handoff.
 */
export async function POST(request: Request) {
  const requestOrigin = getRequestOrigin(request);
  try {
    const { conversation, site, origin } = await requireWidgetSession(request);
    const visitorMessageId = await readVisitorMessageId(request);

    if (!site.ai_agent_enabled) return widgetJson({ outcome: "skipped" }, 200, origin);

    const turn = runTurn({ conversationId: conversation.id, visitorMessageId, site });
    // Keep the function alive until the turn ends, even if the visitor leaves.
    after(() => turn.catch(() => undefined));
    const result = await turn;

    if (result.outcome === "not_found") throw new WidgetRequestError(404, "Message not found.");
    return widgetJson({ outcome: result.outcome, message: result.message ?? null }, 200, origin);
  } catch (error) {
    logger.error("widget.reply.failed", error);
    return widgetError(error, requestOrigin);
  }
}

export function OPTIONS(request: Request) {
  return widgetPreflight(request);
}
