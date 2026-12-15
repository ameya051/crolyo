/**
 * Public marketing facts shared by metadata, robots, sitemap, JSON-LD and
 * llms.txt. SITE_URL is the canonical production origin, deliberately not the
 * env-based getSiteUrl(): canonicals must never point at localhost or ngrok.
 */
export const SITE_URL = "https://crolyo.ameyashr.in";

export const SITE_NAME = "Crolyo";

/**
 * One-sentence definition of the product, used verbatim by the homepage JSON-LD, llms.txt and /docs.
 * The hero subtitle (app/(home)/_components/hero.tsx) is the same sentence without the "Crolyo is live chat…" opening,
 * which the headline already covers; keep the two in step.
 */
export const PRODUCT_DEFINITION =
  "Crolyo is live chat for your website that lets your team answer every visitor from Slack, so no question or lead goes unanswered, with an AI agent that handles the routine ones for you.";

/** Default page title, also used for the Open Graph and Twitter titles. */
export const SITE_TITLE = "Crolyo: Slack-native live chat for your website";

/** Site-wide meta, Open Graph and Twitter description. Outcome first, product category in the first words. */
export const SITE_DESCRIPTION =
  "Live chat for your website, answered from Slack. Reply to every visitor in seconds, never miss a lead, and let an AI agent handle routine questions.";

/** Public contact address shown in the legal pages and llms.txt. Change it here only. */
export const CONTACT_EMAIL = "ameyshri051@gmail.com";
