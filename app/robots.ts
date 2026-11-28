import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

// Dashboard, auth and API routes have nothing for crawlers to index.
const disallow = ["/api/", "/overview", "/sites", "/settings", "/signin"];

// AI search and answer engines, listed so they are allowed explicitly.
const aiCrawlers = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow },
      { userAgent: aiCrawlers, allow: "/", disallow },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
