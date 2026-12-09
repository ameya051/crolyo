import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Widget config is published as a static JSON file per site in a public
 * Storage bucket, so the loader can fetch it from Supabase's CDN instead of
 * calling /api/widget/config. The API route stays as the fallback.
 */
export const WIDGET_CONFIG_BUCKET = "widget-config";

// Free-plan Storage has no cache invalidation on overwrite, so this TTL bounds
// how stale a customer's widget can be: up to ~2x this (CDN + browser cache).
const WIDGET_CONFIG_CACHE_SECONDS = 30;

export const WIDGET_CONFIG_SITE_COLUMNS = "id, name, primary_color, welcome_message";

export type WidgetConfigSite = {
  id: string;
  name: string;
  primary_color: string;
  welcome_message: string;
};

export type PublicWidgetConfig = {
  siteId: string;
  name: string;
  primaryColor: string;
  welcomeMessage: string;
  realtime: { url: string; publishableKey: string };
};

function realtimeUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not configured");
  return `${url.replace(/^http/, "ws")}/realtime/v1`;
}

export function buildWidgetConfig(site: WidgetConfigSite): PublicWidgetConfig {
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!publishableKey) throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not configured");

  return {
    siteId: site.id,
    name: site.name,
    primaryColor: site.primary_color,
    welcomeMessage: site.welcome_message,
    realtime: { url: realtimeUrl(), publishableKey },
  };
}

function objectPath(siteId: string): string {
  return `${siteId}.json`;
}

/** Writes the site's config file. `admin` must use the service key. */
export async function uploadWidgetConfig(admin: SupabaseClient, site: WidgetConfigSite): Promise<void> {
  const body = new Blob([JSON.stringify(buildWidgetConfig(site))], { type: "application/json" });
  const { error } = await admin.storage.from(WIDGET_CONFIG_BUCKET).upload(objectPath(site.id), body, {
    upsert: true,
    contentType: "application/json",
    cacheControl: String(WIDGET_CONFIG_CACHE_SECONDS),
  });
  if (error) throw error;
}

export async function removeWidgetConfig(admin: SupabaseClient, siteId: string): Promise<void> {
  const { error } = await admin.storage.from(WIDGET_CONFIG_BUCKET).remove([objectPath(siteId)]);
  if (error) throw error;
}
