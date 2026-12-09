import { getRequestOrigin, requireWidgetSite, widgetError, widgetJson, widgetPreflight } from "@/lib/widget";
import { buildWidgetConfig } from "@/lib/widget-config";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";

// Fallback for the CDN-hosted config file (see lib/widget-config.ts): used by
// sites whose file is missing, or when the loader was built without a CDN URL.
export async function GET(request: Request) {
  const origin = getRequestOrigin(request);
  try {
    const siteId = new URL(request.url).searchParams.get("site_id") ?? "";
    const { site, origin: allowedOrigin } = await requireWidgetSite(request, siteId);
    return widgetJson(buildWidgetConfig(site), 200, allowedOrigin);
  } catch (error) {
    logger.warn("widget.config.failed", { reason: error instanceof Error ? error.message : "unknown" });
    return widgetError(error, origin);
  }
}

export function OPTIONS(request: Request) {
  return widgetPreflight(request);
}
