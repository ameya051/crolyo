import type { MetadataRoute } from "next";

import { DOCS_PAGES } from "@/app/(marketing)/docs/_lib/pages";
import { SITE_URL } from "@/lib/site-config";

// Public pages that return 200. Auth and dashboard routes are left out on purpose.
const MARKETING_ROUTES = ["", "/pricing", "/terms", "/privacy", "/refund"];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  const paths = [...MARKETING_ROUTES, ...DOCS_PAGES.map((page) => page.href)];
  return paths.map((path) => ({ url: `${SITE_URL}${path}`, lastModified }));
}
