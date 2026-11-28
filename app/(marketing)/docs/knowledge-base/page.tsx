import Link from "next/link";

import { ComingSoon, DocHeader, DocSection } from "@/app/(marketing)/docs/_components/doc";
import { docMetadata } from "@/app/(marketing)/docs/_lib/pages";
import {
  MAX_FILE_BYTES,
  MAX_SOURCES_PER_SITE,
  MAX_TEXT_SOURCE_CHARS,
} from "@/lib/validations/knowledge";

export const metadata = docMetadata("/docs/knowledge-base");

const MAX_FILE_MB = MAX_FILE_BYTES / (1024 * 1024);

export default function KnowledgeBasePage() {
  return (
    <>
      <DocHeader href="/docs/knowledge-base" />

      <ComingSoon>
        The knowledge base is being rolled out and shows as &quot;Soon&quot; on the Knowledge tab of the dashboard.
        This page describes how it works once it&apos;s available.
      </ComingSoon>

      <DocSection id="what-it-is" title="What the knowledge base is for">
        <p>
          The knowledge base is the set of content the <Link href="/docs/ai-handoff">AI agent</Link> answers from.
          The agent only uses what&apos;s in it, so add your help pages, FAQs and policies. Each site has its own
          knowledge base, with up to {MAX_SOURCES_PER_SITE} sources.
        </p>
      </DocSection>

      <DocSection id="sources" title="Adding sources">
        <p>
          There are three kinds of source:
        </p>
        <ul>
          <li>
            <strong>Web pages.</strong> Enter a URL, like <code>https://example.com/help</code>. Tick{" "}
            <strong>Also add linked pages</strong> to follow links on the same domain, up to 20 pages.
          </li>
          <li>
            <strong>Files.</strong> Upload a PDF, Word (<code>.docx</code>), text (<code>.txt</code>) or Markdown (
            <code>.md</code>) file of up to {MAX_FILE_MB} MB. Scanned PDFs without selectable text aren&apos;t
            supported. You can replace a file later.
          </li>
          <li>
            <strong>Text.</strong> Paste text with a title, up to {MAX_TEXT_SOURCE_CHARS.toLocaleString("en-US")}{" "}
            characters. You can edit it later.
          </li>
        </ul>
        <p>New sources are processed in the background. The dashboard shows each source&apos;s status, page count and when it last synced.</p>
      </DocSection>

      <DocSection id="re-sync" title="How re-sync works">
        <p>
          Web page sources are checked for updates on a schedule you choose: <strong>every 6 hours</strong>,{" "}
          <strong>daily</strong> (the default), <strong>weekly</strong> or <strong>manually only</strong>. You can
          change the schedule for each source at any time.
        </p>
        <ul>
          <li>
            <strong>Re-sync.</strong> Click <strong>Re-sync</strong> on a web page or file source to process it again
            without waiting for the schedule.
          </li>
          <li>
            <strong>Webhook.</strong> Each web page source can have its own webhook URL. Send a <code>POST</code> to
            it, for example from your docs deploy, to re-sync that source straight away. The URL contains a secret
            token. Click <strong>New webhook URL</strong> to replace the token, or remove the webhook from the dashboard.
          </li>
        </ul>
        <p>
          Files and text sources don&apos;t sync on a schedule. They update when you replace the file or edit the
          text, or when you re-sync a file.
        </p>
      </DocSection>

      <DocSection id="conflicts" title="When sources disagree">
        <p>
          If two sources say different things, the agent trusts the one updated most recently. If it&apos;s still
          unclear which is right, it hands the chat to your team instead of guessing. The dashboard also flags
          conflicting content so you can fix it at the source.
        </p>
      </DocSection>
    </>
  );
}
