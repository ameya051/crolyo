import { createHash, randomBytes } from "crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import type {
  MessageSenderType,
  WidgetConversation,
  WidgetMessage,
  WidgetSite,
} from "@/lib/types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const WIDGET_SESSION_HEADER = "x-crolyo-session";

export const WIDGET_SITE_COLUMNS =
  "id, name, primary_color, welcome_message, allowed_domains, slack_connection:slack_connections!sites_slack_connection_fkey(id, bot_token), slack_channel_id, ai_agent_enabled, ai_agent_instructions";

export const WIDGET_CONVERSATION_COLUMNS =
  "id, site_id, slack_connection:slack_connections!conversations_slack_connection_fkey(id, bot_token), slack_channel_id, slack_thread_ts, mode, escalation_reason, escalation_summary";

export const WIDGET_MESSAGE_COLUMNS = "id, sender_type, content, created_at";

/** Longest message we store; matches the `messages.content` CHECK constraint. */
export const MAX_MESSAGE_LENGTH = 2000;

export class WidgetRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export function isUuid(value: string | null): value is string {
  return Boolean(value && UUID_PATTERN.test(value));
}

/** Reads `{ visitorMessageId }` from a widget request body. */
export async function readVisitorMessageId(request: Request): Promise<string> {
  const body = (await request.json().catch(() => ({}))) as { visitorMessageId?: unknown };
  const id = typeof body.visitorMessageId === "string" ? body.visitorMessageId : null;
  if (!isUuid(id)) throw new WidgetRequestError(400, "A valid visitorMessageId is required.");
  return id;
}

/**
 * Browsers omit Origin on same-origin GETs, which happens when the widget runs
 * on Crolyo's own site. Sec-Fetch-Site can't be set by page scripts, so it
 * tells us the origin is our own.
 */
export function getRequestOrigin(request: Request): string | null {
  const origin =
    request.headers.get("origin") ??
    (request.headers.get("sec-fetch-site") === "same-origin" ? request.url : null);
  if (!origin) return null;

  try {
    const parsed = new URL(origin);
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isAllowedOrigin(origin: string | null, allowedDomains: string[]): boolean {
  if (!origin) return false;

  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return allowedDomains.some((domain) => domain.trim().toLowerCase() === hostname);
  } catch {
    return false;
  }
}

export function widgetCorsHeaders(origin: string | null): HeadersInit {
  if (!origin) return { Vary: "Origin" };

  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": `Content-Type, ${WIDGET_SESSION_HEADER}`,
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

/**
 * Preflight only enables the requesting origin. Each actual request still
 * validates that origin against the site's persisted allowlist.
 */
export function widgetPreflight(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: widgetCorsHeaders(getRequestOrigin(request)),
  });
}

export function widgetJson(body: unknown, status: number, origin: string | null): Response {
  return Response.json(body, {
    status,
    headers: {
      ...widgetCorsHeaders(origin),
      "Cache-Control": "no-store",
    },
  });
}

export function widgetError(error: unknown, origin: string | null): Response {
  if (error instanceof WidgetRequestError) {
    return widgetJson({ error: error.message }, error.status, origin);
  }

  return widgetJson({ error: "Unable to process the widget request." }, 500, origin);
}

export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function toWidgetMessage(message: {
  id: string;
  sender_type: MessageSenderType;
  content: string;
  created_at: string;
}): WidgetMessage {
  return {
    id: message.id,
    senderType: message.sender_type,
    content: message.content,
    createdAt: message.created_at,
  };
}

export async function requireWidgetSite(request: Request, siteId: string): Promise<{
  site: WidgetSite;
  origin: string;
}> {
  if (!isUuid(siteId)) {
    throw new WidgetRequestError(400, "Invalid site id.");
  }

  const origin = getRequestOrigin(request);
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("sites")
    .select(WIDGET_SITE_COLUMNS)
    .eq("id", siteId)
    .maybeSingle();

  if (error || !data) {
    throw new WidgetRequestError(404, "Site not found.");
  }

  const site = data as unknown as WidgetSite;
  return { site, origin: assertAllowedOrigin(origin, site) };
}

function assertAllowedOrigin(origin: string | null, site: WidgetSite): string {
  if (!isAllowedOrigin(origin, site.allowed_domains ?? [])) {
    throw new WidgetRequestError(403, "This domain is not allowed for the widget.");
  }
  return origin!;
}

export async function requireWidgetSession(request: Request): Promise<{
  conversation: WidgetConversation;
  site: WidgetSite;
  origin: string;
}> {
  const token = request.headers.get(WIDGET_SESSION_HEADER);
  if (!token || token.length < 32) {
    throw new WidgetRequestError(401, "A valid widget session is required.");
  }

  // One round trip: the conversation with its site embedded via the site_id FK.
  const admin = createAdminClient();
  const { data, error: conversationError } = await admin
    .from("conversations")
    .select(`${WIDGET_CONVERSATION_COLUMNS}, site:sites!inner(${WIDGET_SITE_COLUMNS})`)
    .eq("session_token_hash", hashSessionToken(token))
    .maybeSingle();

  if (conversationError || !data) {
    throw new WidgetRequestError(401, "Widget session not found.");
  }

  const { site, ...conversation } = data as unknown as WidgetConversation & { site: WidgetSite };
  return {
    conversation,
    site,
    origin: assertAllowedOrigin(getRequestOrigin(request), site),
  };
}
