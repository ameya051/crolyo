import { widgetHandoff } from "@/lib/agent/handoff";
import { logger } from "@/lib/logger";
import {
  getRequestOrigin,
  readVisitorMessageId,
  requireWidgetSession,
  widgetError,
  widgetJson,
  widgetPreflight,
} from "@/lib/widget";

export const runtime = "nodejs";

/**
 * Called by the widget when its /reply request failed or went silent. Hands
 * the conversation to a human unless the message was already answered or the
 * conversation already left AI mode. Safe to call more than once.
 */
export async function POST(request: Request) {
  const requestOrigin = getRequestOrigin(request);
  try {
    const { conversation, site, origin } = await requireWidgetSession(request);
    const visitorMessageId = await readVisitorMessageId(request);

    const result = await widgetHandoff({ conversationId: conversation.id, visitorMessageId, site });
    return widgetJson(result, 200, origin);
  } catch (error) {
    logger.error("widget.handoff.failed", error);
    return widgetError(error, requestOrigin);
  }
}

export function OPTIONS(request: Request) {
  return widgetPreflight(request);
}
