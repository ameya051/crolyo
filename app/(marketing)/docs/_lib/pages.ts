import type { Metadata } from "next";

export type DocPage = {
  href: string;
  /** Used for <title> (through the root template) and the page heading. */
  title: string;
  navLabel: string;
  description: string;
};

/** Every docs page. The sidebar, the overview links, sitemap.ts and llms.txt read from this list. */
export const DOCS_PAGES = [
  {
    href: "/docs",
    title: "Documentation",
    navLabel: "Overview",
    description:
      "How to install the Crolyo chat widget, connect Slack, and set up the AI agent and knowledge base.",
  },
  {
    href: "/docs/install",
    title: "Install the widget",
    navLabel: "Install the widget",
    description:
      "Add the Crolyo chat widget to any website with one script tag before the closing body tag, and allow your domains.",
  },
  {
    href: "/docs/nextjs",
    title: "Install in Next.js",
    navLabel: "Next.js",
    description:
      "Add the Crolyo chat widget to a Next.js app with next/script, for both the App Router and the Pages Router.",
  },
  {
    href: "/docs/slack",
    title: "Connect Slack",
    navLabel: "Connect Slack",
    description:
      "Connect a Slack workspace to Crolyo, pick the channel visitor chats go to, and reply to visitors from Slack threads.",
  },
  {
    href: "/docs/knowledge-base",
    title: "Knowledge base",
    navLabel: "Knowledge base",
    description:
      "Add web pages, files and text to the Crolyo knowledge base, and learn how URL sources re-sync.",
  },
  {
    href: "/docs/ai-handoff",
    title: "AI agent and hand-off",
    navLabel: "AI agent and hand-off",
    description:
      "How the Crolyo AI agent answers visitors from your knowledge base, and when it hands the chat off to your team in Slack.",
  },
] as const satisfies readonly DocPage[];

export type DocHref = (typeof DOCS_PAGES)[number]["href"];

export function getDocPage(href: DocHref): DocPage {
  return DOCS_PAGES.find((page) => page.href === href)!;
}

export function docMetadata(href: DocHref): Metadata {
  const page = getDocPage(href);
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.href },
  };
}
