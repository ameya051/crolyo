/**
 * One-off: publish the CDN widget config file for every existing site.
 * Safe to re-run (uploads overwrite). Needs NEXT_PUBLIC_SUPABASE_URL,
 * NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY in the
 * environment; Bun loads .env.local automatically.
 *
 *   bun scripts/backfill-widget-config.ts
 */
import { createAdminClient } from "../lib/supabase/admin";
import { uploadWidgetConfig, WIDGET_CONFIG_SITE_COLUMNS, type WidgetConfigSite } from "../lib/widget-config";

const admin = createAdminClient();
const { data, error } = await admin.from("sites").select(WIDGET_CONFIG_SITE_COLUMNS);
if (error) throw error;

const sites = (data ?? []) as WidgetConfigSite[];
let failed = 0;
for (const site of sites) {
  try {
    await uploadWidgetConfig(admin, site);
    console.log(`published ${site.id}`);
  } catch (uploadError) {
    failed += 1;
    console.error(`failed ${site.id}`, uploadError);
  }
}

console.log(`Done: ${sites.length - failed}/${sites.length} published.`);
if (failed > 0) process.exit(1);
