import Link from "next/link";

import { CodeBlock, DocHeader, DocSection } from "@/app/(marketing)/docs/_components/doc";
import { docMetadata } from "@/app/(marketing)/docs/_lib/pages";
import { SITE_URL } from "@/lib/site-config";

export const metadata = docMetadata("/docs/install");

// Same tag the dashboard's embed snippet copies (components/dashboard/embed-snippet.tsx).
const SNIPPET = `<script src="${SITE_URL}/widget.js" data-site-id="YOUR_SITE_ID" async defer></script>`;

export default function InstallPage() {
  return (
    <>
      <DocHeader href="/docs/install" />

      <DocSection id="add-the-script" title="Add the script tag">
        <p>
          In your Crolyo dashboard, open your site and go to the <strong>Widget</strong> tab. Under{" "}
          <strong>Install on your site</strong>, copy the snippet. It already contains your site ID.
        </p>
        <CodeBlock title="HTML">{SNIPPET}</CodeBlock>
        <p>
          Paste it just before the closing <code>&lt;/body&gt;</code> tag on every page where you want the chat
          widget. A &quot;Chat with us&quot; button appears in the bottom-right corner of the page. The rest of the
          chat only loads when a visitor clicks it.
        </p>
        <p>
          Using Next.js? Follow the <Link href="/docs/nextjs">Next.js guide</Link> instead.
        </p>
      </DocSection>

      <DocSection id="allowed-domains" title="Allow your domains">
        <p>
          The widget only loads on domains you have allowed. The primary domain you entered when you added the site
          is allowed automatically. To add more, open the site&apos;s <strong>Settings</strong> tab and list them
          under <strong>Allowed domains</strong>, one per line.
        </p>
        <ul>
          <li>
            Domains must match exactly. <code>example.com</code> and <code>www.example.com</code> are different, so
            add both if your site answers on both.
          </li>
          <li>Enter the domain only, without paths. A leading <code>https://</code> is removed for you.</li>
          <li>
            Domains need a dot, like <code>example.com</code>, so plain <code>localhost</code> can&apos;t be added.
            Test the widget on a deployed or preview domain that you have allowed.
          </li>
        </ul>
        <p>On a domain that isn&apos;t allowed, the widget doesn&apos;t appear, and the browser console shows a warning that Crolyo chat couldn&apos;t initialize.</p>
      </DocSection>

      <DocSection id="customize" title="Customize the widget">
        <p>
          On the <strong>Widget</strong> tab you can set a <strong>brand color</strong> and a{" "}
          <strong>welcome message</strong>, the first message visitors see when they open the chat. A live preview
          shows the result. Visitors see your changes the next time the widget loads, and you don&apos;t need to
          change the script tag.
        </p>
      </DocSection>

      <DocSection id="next-step" title="Next step">
        <p>
          <Link href="/docs/slack">Connect Slack</Link> so visitor messages reach your team.
        </p>
      </DocSection>
    </>
  );
}
