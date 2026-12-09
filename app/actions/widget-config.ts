"use server";

import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/types";
import {
  removeWidgetConfig,
  uploadWidgetConfig,
  WIDGET_CONFIG_SITE_COLUMNS,
  type WidgetConfigSite,
} from "@/lib/widget-config";
import { isUuid } from "@/lib/widget";

/** Reads the site through the caller's session, so RLS proves ownership. */
async function requireOwnedSite(siteId: string): Promise<{ error: string } | { site: WidgetConfigSite }> {
  if (!isUuid(siteId)) return { error: "Invalid site id." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("sites")
    .select(WIDGET_CONFIG_SITE_COLUMNS)
    .eq("id", siteId)
    .maybeSingle();
  if (error || !data) return { error: "Site not found." };
  return { site: data as WidgetConfigSite };
}

/** Publishes the site's widget config to the CDN. Call after creating or updating a site. */
export async function publishWidgetConfig(siteId: string): Promise<ActionResult> {
  const owned = await requireOwnedSite(siteId);
  if ("error" in owned) return { error: owned.error };

  try {
    await uploadWidgetConfig(createAdminClient(), owned.site);
    logger.info("widget_config.publish.succeeded", { siteId });
    return { ok: true, data: null };
  } catch (error) {
    logger.error("widget_config.publish.failed", error, { siteId });
    return { error: "Could not publish the widget configuration." };
  }
}

/** Removes the site's widget config from the CDN. Call before deleting a site. */
export async function unpublishWidgetConfig(siteId: string): Promise<ActionResult> {
  const owned = await requireOwnedSite(siteId);
  if ("error" in owned) return { error: owned.error };

  try {
    await removeWidgetConfig(createAdminClient(), siteId);
    logger.info("widget_config.unpublish.succeeded", { siteId });
    return { ok: true, data: null };
  } catch (error) {
    logger.error("widget_config.unpublish.failed", error, { siteId });
    return { error: "Could not remove the widget configuration." };
  }
}
