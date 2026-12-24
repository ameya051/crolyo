import { publishWidgetConfig, unpublishWidgetConfig } from "@/app/actions/widget-config";
import { createClient } from "@/lib/supabase/client";
import { clientLogger } from "@/lib/logger.client";
import type {
  CreateSiteRequest,
  DeleteSiteRequest,
  DeleteSiteResponse,
  Site,
  SiteMutationResponse,
  SitePublicRow,
  SiteResponse,
  SitesResponse,
  SlackWorkspacesResponse,
  UpdateSiteRequest,
} from "@/lib/types";
import {
  createSiteSchema,
  deleteSiteSchema,
  MAX_SITES_PER_USER,
  normalizeDomain,
  updateSiteSchema,
} from "@/lib/validations/site";

const SITE_PUBLIC_SELECT =
  "id, user_id, name, primary_color, welcome_message, allowed_domains, created_at, updated_at, slack_connection_id, slack_channel_id, slack_channel_name, slack_connection:slack_connections!sites_slack_connection_fkey(workspace_name), ai_agent_enabled, ai_agent_instructions" as const;

// The CDN copy of the widget config is best-effort: if publishing fails, the
// save still succeeds and the widget falls back to /api/widget/config.
async function syncWidgetConfig(siteId: string, action: "publish" | "unpublish") {
  try {
    const result = action === "publish" ? await publishWidgetConfig(siteId) : await unpublishWidgetConfig(siteId);
    if (result.error) clientLogger.warn(`sites.widget_config.${action}_failed`, { siteId });
  } catch (error) {
    clientLogger.error(`sites.widget_config.${action}_failed`, error, { siteId });
  }
}

function mapSiteRow(row: SitePublicRow): Site {
  const allowedDomains = row.allowed_domains ?? [];
  const slackConnected = Boolean(row.slack_channel_id && row.slack_connection_id);

  return {
    id: row.id,
    name: row.name,
    domain: allowedDomains[0] ?? "",
    primaryColor: row.primary_color,
    welcomeMessage: row.welcome_message,
    allowedDomains,
    slackStatus: slackConnected ? "connected" : "disconnected",
    slackConnectionId: row.slack_connection_id ?? null,
    slackWorkspaceName: row.slack_connection?.workspace_name ?? null,
    slackChannelId: row.slack_channel_id ?? null,
    slackChannelName: row.slack_channel_name ?? null,
    aiAgentEnabled: row.ai_agent_enabled ?? false,
    aiAgentInstructions: row.ai_agent_instructions ?? "",
    createdAt: row.created_at,
  };
}

export async function listSites(): Promise<SitesResponse> {
  clientLogger.info("sites.list.started");
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sites")
    .select(SITE_PUBLIC_SELECT)
    .order("created_at", { ascending: false });

  if (error) {
    clientLogger.error("sites.list.failed", error, { errorCode: error.code });
    return { sites: [], error: "Could not load your sites. Please try again." };
  }

  clientLogger.info("sites.list.succeeded", { siteCount: data.length });
  return { sites: (data as unknown as SitePublicRow[]).map(mapSiteRow) };
}

export async function getSiteById(id: string): Promise<SiteResponse> {
  clientLogger.info("sites.get.started", { siteId: id });
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sites")
    .select(SITE_PUBLIC_SELECT)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    clientLogger.error("sites.get.failed", error, { siteId: id, errorCode: error.code });
    return { site: null, error: "Could not load this site. Please try again." };
  }

  clientLogger.info("sites.get.succeeded", { siteId: id, found: Boolean(data) });
  return { site: data ? mapSiteRow(data as unknown as SitePublicRow) : null };
}

export async function createSite(req: CreateSiteRequest): Promise<SiteMutationResponse> {
  clientLogger.info("sites.create.started");
  const normalized = { ...req, domain: normalizeDomain(req.domain) };
  const validated = createSiteSchema.safeParse(normalized);
  if (!validated.success) {
    clientLogger.warn("sites.create.validation_failed");
    return { error: validated.error.issues[0]?.message ?? "Please check the site details and try again." };
  }

  const supabase = createClient();
  const { data: userRecord, error: userError } = await supabase
    .from("users")
    .select("id")
    .maybeSingle();

  if (userError || !userRecord) {
    clientLogger.error("sites.create.user_lookup_failed", userError, { errorCode: userError?.code });
    return { error: "Could not identify your account. Please sign in again." };
  }

  const { data, error } = await supabase
    .from("sites")
    .insert({
      user_id: userRecord.id,
      name: validated.data.name.trim(),
      allowed_domains: [validated.data.domain],
      primary_color: validated.data.primaryColor,
    })
    .select(SITE_PUBLIC_SELECT)
    .single();

  if (error?.message === "site_limit_reached") {
    clientLogger.warn("sites.create.limit_reached");
    return { error: `You've reached the ${MAX_SITES_PER_USER}-site limit.` };
  }
  if (error || !data) {
    clientLogger.error("sites.create.failed", error, { errorCode: error?.code });
    return { error: "Could not create the site. Please try again." };
  }

  clientLogger.info("sites.create.succeeded", { siteId: data.id });
  await syncWidgetConfig(data.id, "publish");
  return { site: mapSiteRow(data as unknown as SitePublicRow) };
}

export async function updateSite(req: UpdateSiteRequest): Promise<SiteMutationResponse> {
  clientLogger.info("sites.update.started", { siteId: req.id });
  const normalized = {
    ...req,
    domain: normalizeDomain(req.domain),
    allowedDomains: (req.allowedDomains ?? []).map(normalizeDomain).filter(Boolean),
  };
  const validated = updateSiteSchema.safeParse(normalized);
  if (!validated.success) {
    clientLogger.warn("sites.update.validation_failed", { siteId: req.id });
    return { error: validated.error.issues[0]?.message ?? "Please check the site details and try again." };
  }

  const { id, name, domain, allowedDomains, primaryColor, welcomeMessage } = validated.data;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sites")
    .update({
      name: name.trim(),
      allowed_domains: Array.from(new Set([domain, ...allowedDomains])),
      primary_color: primaryColor,
      welcome_message: welcomeMessage,
    })
    .eq("id", id)
    .select(SITE_PUBLIC_SELECT)
    .single();

  if (error || !data) {
    clientLogger.error("sites.update.failed", error, { siteId: id, errorCode: error?.code });
    return { error: "Could not update the site. Please try again." };
  }

  clientLogger.info("sites.update.succeeded", { siteId: data.id });
  await syncWidgetConfig(data.id, "publish");
  return { site: mapSiteRow(data as unknown as SitePublicRow) };
}

export async function listSlackWorkspaces(): Promise<SlackWorkspacesResponse> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("slack_connections")
    .select("id, workspace_name")
    .order("workspace_name", { ascending: true });

  if (error) {
    clientLogger.error("slack.workspaces.list.failed", error, { errorCode: error.code });
    return { workspaces: [], error: "Could not load your Slack workspaces. Please try again." };
  }
  return { workspaces: data.map((row) => ({ id: row.id as string, name: row.workspace_name as string })) };
}

/**
 * Counts open chats whose thread is in this workspace although their site has since moved to
 * another one. Chats of disconnected sites are left out: they no longer reach Slack anyway.
 * Null if the count couldn't be loaded.
 */
export async function countMovedSiteChats(connectionId: string): Promise<number | null> {
  const supabase = createClient();
  const { count, error } = await supabase
    .from("conversations")
    .select("id, site:sites!inner(slack_connection_id)", { count: "exact", head: true })
    .eq("slack_connection_id", connectionId)
    .eq("status", "open")
    // Also drops null, i.e. disconnected sites.
    .neq("site.slack_connection_id", connectionId);

  if (error || count === null) {
    clientLogger.error("slack.workspaces.count_chats.failed", error, { connectionId, errorCode: error?.code });
    return null;
  }
  return count;
}

async function updateSiteSlack(
  siteId: string,
  values: Record<string, string | null>,
  action: "link" | "unlink"
): Promise<SiteMutationResponse> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("sites")
    .update({ ...values, slack_channel_id: null, slack_channel_name: null })
    .eq("id", siteId)
    .select(SITE_PUBLIC_SELECT)
    .single();

  if (error || !data) {
    clientLogger.error(`sites.slack.${action}_failed`, error, { siteId, errorCode: error?.code });
    return { error: "Could not update Slack for this site. Please try again." };
  }
  clientLogger.info(`sites.slack.${action}_succeeded`, { siteId });
  return { site: mapSiteRow(data as unknown as SitePublicRow) };
}

/**
 * Points a site at a workspace the user already connected, without another trip through Slack.
 * The database rejects a connection that belongs to someone else.
 */
export async function linkSlackWorkspace(siteId: string, connectionId: string): Promise<SiteMutationResponse> {
  return updateSiteSlack(siteId, { slack_connection_id: connectionId }, "link");
}

/** Disconnects one site. The workspace stays connected for the user's other sites. */
export async function unlinkSlack(siteId: string): Promise<SiteMutationResponse> {
  return updateSiteSlack(
    siteId,
    {
      slack_connection_id: null,
      // Legacy columns: left set, backfill_slack_connections() would link the site again.
      slack_workspace_id: null,
      slack_workspace_name: null,
      slack_bot_token: null,
    },
    "unlink"
  );
}

export async function deleteSite(req: DeleteSiteRequest): Promise<DeleteSiteResponse> {
  clientLogger.info("sites.delete.started", { siteId: req.id });
  const validated = deleteSiteSchema.safeParse(req);
  if (!validated.success) {
    clientLogger.warn("sites.delete.validation_failed", { siteId: req.id });
    return { error: validated.error.issues[0]?.message ?? "Invalid site id." };
  }

  // Remove the CDN file first: once the row is gone, ownership can't be checked.
  await syncWidgetConfig(validated.data.id, "unpublish");

  const supabase = createClient();
  const { error } = await supabase.from("sites").delete().eq("id", validated.data.id);

  if (error) {
    clientLogger.error("sites.delete.failed", error, { siteId: validated.data.id, errorCode: error.code });
    return { error: "Could not delete the site. Please try again." };
  }

  clientLogger.info("sites.delete.succeeded", { siteId: validated.data.id });
  return { ok: true };
}
