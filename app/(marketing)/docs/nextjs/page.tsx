import Link from "next/link";

import { CodeBlock, DocHeader, DocSection } from "@/app/(marketing)/docs/_components/doc";
import { docMetadata } from "@/app/(marketing)/docs/_lib/pages";
import { SITE_URL } from "@/lib/site-config";

export const metadata = docMetadata("/docs/nextjs");

const APP_ROUTER = `import Script from "next/script";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Script
          src="${SITE_URL}/widget.js"
          data-site-id="YOUR_SITE_ID"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}`;

const PAGES_ROUTER = `import type { AppProps } from "next/app";
import Script from "next/script";

export default function App({ Component, pageProps }: AppProps) {
  return (
    <>
      <Component {...pageProps} />
      <Script
        src="${SITE_URL}/widget.js"
        data-site-id="YOUR_SITE_ID"
        strategy="afterInteractive"
      />
    </>
  );
}`;

export default function NextjsPage() {
  return (
    <>
      <DocHeader href="/docs/nextjs" />

      <DocSection id="before-you-start" title="Before you start">
        <p>
          Copy your site ID from the snippet on your site&apos;s <strong>Widget</strong> tab in the dashboard. It&apos;s
          the value of <code>data-site-id</code>. Make sure the domain your app runs on is in the site&apos;s{" "}
          <Link href="/docs/install#allowed-domains">allowed domains</Link>.
        </p>
      </DocSection>

      <DocSection id="app-router" title="App Router">
        <p>
          Add the widget once in your root layout with <code>next/script</code>, so it loads on every page. Next.js
          passes the <code>data-site-id</code> attribute through to the script tag.
        </p>
        <CodeBlock title="app/layout.tsx">{APP_ROUTER}</CodeBlock>
      </DocSection>

      <DocSection id="pages-router" title="Pages Router">
        <p>
          Add the same <code>Script</code> to your custom <code>App</code>.
        </p>
        <CodeBlock title="pages/_app.tsx">{PAGES_ROUTER}</CodeBlock>
      </DocSection>

      <DocSection id="notes" title="Notes">
        <ul>
          <li>
            Add the script once, in a layout. Don&apos;t also paste the plain <code>&lt;script&gt;</code> tag, or the
            widget will load twice.
          </li>
          <li>
            The widget mounts itself in a shadow root, so your app&apos;s CSS doesn&apos;t affect it and its styles
            don&apos;t leak into your app.
          </li>
          <li>
            The conversation is kept for the browser tab, so a visitor who reloads or moves to another page and opens
            the chat again sees the same conversation.
          </li>
        </ul>
      </DocSection>

      <DocSection id="next-step" title="Next step">
        <p>
          <Link href="/docs/slack">Connect Slack</Link> so visitor messages reach your team.
        </p>
      </DocSection>
    </>
  );
}
