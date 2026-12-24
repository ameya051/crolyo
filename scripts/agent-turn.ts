/**
 * Runs one LangGraph agent turn for an existing visitor message, against the
 * database in .env, without going through the widget or /api/widget/reply.
 * Handy for rerunning a turn by hand. A message that already has an
 * agent_runs row returns `duplicate`.
 *
 *   bun --env-file=.env scripts/agent-turn.ts <visitorMessageId>
 *   AGENT_FAULT=model_error_once bun --env-file=.env scripts/agent-turn.ts <visitorMessageId>
 *
 * The conversation must be in AI mode on a site with the agent enabled. The
 * reply streams to the widget over Realtime if it's open on that conversation.
 */
import { runTurn } from "@/lib/agent/turn";
import { createAdminClient } from "@/lib/supabase/admin";
import type { WidgetSite } from "@/lib/types";
import { WIDGET_SITE_COLUMNS } from "@/lib/widget";

const visitorMessageId = process.argv[2];
if (!visitorMessageId) {
  console.error("Usage: bun --env-file=.env scripts/agent-turn.ts <visitorMessageId>");
  process.exit(1);
}

const admin = createAdminClient();
const { data: message, error: messageError } = await admin
  .from("messages")
  .select("conversation_id, conversations(site_id)")
  .eq("id", visitorMessageId)
  .single();
if (messageError || !message) throw messageError ?? new Error("Message not found");

const siteId = (message.conversations as unknown as { site_id: string }).site_id;
const { data: site, error: siteError } = await admin.from("sites").select(WIDGET_SITE_COLUMNS).eq("id", siteId).single();
if (siteError || !site) throw siteError ?? new Error("Site not found");

const result = await runTurn({
  conversationId: message.conversation_id as string,
  visitorMessageId,
  site: site as unknown as WidgetSite,
});
console.log("\nresult:", result);
