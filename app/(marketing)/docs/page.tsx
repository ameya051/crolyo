import Link from "next/link";

import { DocHeader, DocSection } from "@/app/(marketing)/docs/_components/doc";
import { DOCS_PAGES, docMetadata } from "@/app/(marketing)/docs/_lib/pages";
import { PRODUCT_DEFINITION } from "@/lib/site-config";

export const metadata = docMetadata("/docs");

export default function DocsOverviewPage() {
  const guides = DOCS_PAGES.filter((page) => page.href !== "/docs");
  return (
    <>
      <DocHeader href="/docs" />

      <DocSection id="what-is-crolyo" title="What Crolyo is">
        <p>{PRODUCT_DEFINITION}</p>
        <p>
          Visitors open a small chat widget on your site, with no account needed. Each conversation is posted to the
          Slack channel you choose, and when someone on your team replies in that Slack thread, the reply appears in
          the visitor&apos;s chat in real time. You can answer from Slack on desktop or on your phone.
        </p>
      </DocSection>

      <DocSection id="getting-started" title="Getting started">
        <ol>
          <li>
            <Link href="/signup">Create an account</Link> and add a site with its domain.
          </li>
          <li>
            <Link href="/docs/install">Paste the widget script tag</Link> into your site, or follow the{" "}
            <Link href="/docs/nextjs">Next.js guide</Link>.
          </li>
          <li>
            <Link href="/docs/slack">Connect Slack</Link> and pick the channel visitor chats should go to.
          </li>
        </ol>
      </DocSection>

      <DocSection id="guides" title="Guides">
        <ul>
          {guides.map((page) => (
            <li key={page.href}>
              <Link href={page.href}>{page.title}</Link>: {page.description}
            </li>
          ))}
        </ul>
      </DocSection>
    </>
  );
}
