import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/site-config";

// Dashboard, API and auth routes. Keep in sync with the protected routes in proxy.ts.
const PRIVATE_PATHS = [
  "/overview",
  "/sites",
  "/settings",
  "/api",
  "/signin",
  "/signup",
  "/forgot-password",
];

// A crawler that matches a named group ignores the "*" group, so the AI
// crawlers repeat the same disallow list.
const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "PerplexityBot",
  "Google-Extended",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
      { userAgent: AI_CRAWLERS, allow: "/", disallow: PRIVATE_PATHS },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
