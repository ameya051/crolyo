/**
 * Public marketing facts shared by metadata, robots, sitemap, JSON-LD and
 * llms.txt. SITE_URL is the canonical production origin, deliberately not the
 * env-based getSiteUrl(): canonicals must never point at localhost or ngrok.
 */
export const SITE_URL = "https://crolyo.ameyashr.in";

export const SITE_NAME = "Crolyo";

/** One-sentence definition of the product. Keep the homepage, JSON-LD and llms.txt on this exact wording. */
export const PRODUCT_DEFINITION =
  "Crolyo is live chat for your website that lets your team answer every visitor from Slack, so no question or lead goes unanswered, with an AI agent that handles the routine ones for you.";

/** Site-wide meta, Open Graph and Twitter description. Outcome first, product category in the first words. */
export const SITE_DESCRIPTION =
  "Live chat for your website, answered from Slack. Reply to every visitor in seconds, never miss a lead, and let an AI agent handle routine questions.";

/** Public contact address shown in the legal pages and llms.txt. Change it here only. */
export const CONTACT_EMAIL = "ameyshri051@gmail.com";
