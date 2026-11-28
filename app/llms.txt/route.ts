import { DOCS_PAGES } from "@/app/(marketing)/docs/_lib/pages";
import { PLANS, formatPrice } from "@/app/(marketing)/pricing/plans";
import { CONTACT_EMAIL, PRODUCT_DEFINITION, SITE_URL } from "@/lib/site-config";

// Built from the shared constants so the definition, prices, docs list and
// contact address can't drift from the site. Prerendered at build time.
export const dynamic = "force-static";

const COMING_SOON_DOCS = new Set<string>(["/docs/knowledge-base", "/docs/ai-handoff"]);

function buildLlmsTxt(): string {
  const { monthly, annual } = PLANS;
  const docs = DOCS_PAGES.map(
    (page) =>
      `- [${page.title}](${SITE_URL}${page.href}): ${page.description}${COMING_SOON_DOCS.has(page.href) ? " Coming soon." : ""}`
  );

  return [
    "# Crolyo",
    "",
    `> ${PRODUCT_DEFINITION}`,
    "",
    "Teams use Crolyo to answer website visitors in seconds without adopting a helpdesk. Every conversation shows up in Slack, replies from desktop or mobile reach the visitor in real time, and nothing slips through while the team is busy. Built for indie hackers and early-stage founders who want fast support and sales conversations.",
    "",
    "Key facts:",
    "",
    "- Setup: add one script tag before the closing `</body>` tag, then connect a Slack channel to the site. Takes about 2 minutes.",
    "- Widget payload is under 100KB, so it won't hurt Lighthouse scores.",
    "- Works on any website, with native Next.js support.",
    "- AI agent (coming soon, opt-in): answers visitor questions using only your knowledge base, and hands the conversation off to a Slack thread when the visitor asks for a person, the question is high-risk, or the knowledge base doesn't cover it.",
    "- Knowledge base (coming soon): add web pages (optionally crawled, re-synced on a schedule), files (PDF, Word, text, Markdown) and pasted text.",
    `- Pricing: 14-day free trial (no card required), then ${formatPrice(monthly)}/${monthly.period} or ${formatPrice(annual)}/${annual.period}${annual.note ? ` (${annual.note})` : ""}. The AI agent and knowledge base are included in the plan. Payments are processed by Dodo Payments as Merchant of Record.`,
    "- Cancel anytime; access continues until the end of the paid period. Payments are non-refundable except for billing errors or where required by law.",
    "",
    "## Pages",
    "",
    `- [Home](${SITE_URL}/): Product overview and features`,
    `- [Pricing](${SITE_URL}/pricing): Plans, free trial, and billing FAQ`,
    `- [Sign up](${SITE_URL}/signup): Create an account and start the free trial`,
    "",
    "## Docs",
    "",
    ...docs,
    "",
    "## Policies",
    "",
    `- [Terms of Service](${SITE_URL}/terms)`,
    `- [Privacy Policy](${SITE_URL}/privacy)`,
    `- [Refund & Cancellation Policy](${SITE_URL}/refund)`,
    "",
    "## Contact",
    "",
    `- Email: ${CONTACT_EMAIL}`,
    "",
  ].join("\n");
}

export function GET() {
  return new Response(buildLlmsTxt(), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
