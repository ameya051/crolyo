/**
 * Public marketing facts shared by metadata, robots, sitemap, JSON-LD and
 * llms.txt. SITE_URL is the canonical production origin, deliberately not the
 * env-based getSiteUrl(): canonicals must never point at localhost or ngrok.
 */
export const SITE_URL = "https://crolyo.ameyashr.in";

export const SITE_NAME = "Crolyo";

/** One-sentence definition of the product. Keep the homepage, JSON-LD and llms.txt on this exact wording. */
export const PRODUCT_DEFINITION =
  "Crolyo is a live chat widget for websites that opens every visitor conversation as a Slack thread, with an AI agent that answers from your docs and hands off to your team.";

/** Public contact address shown in the legal pages and llms.txt. Change it here only. */
export const CONTACT_EMAIL = "ameyshri051@gmail.com";
