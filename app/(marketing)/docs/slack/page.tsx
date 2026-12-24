import Link from "next/link";

import { DocHeader, DocSection } from "@/app/(marketing)/docs/_components/doc";
import { docMetadata } from "@/app/(marketing)/docs/_lib/pages";

export const metadata = docMetadata("/docs/slack");

export default function SlackPage() {
  return (
    <>
      <DocHeader href="/docs/slack" />

      <DocSection id="connect" title="Connect your workspace">
        <ol>
          <li>
            In the dashboard, open your site and go to the <strong>Slack</strong> tab.
          </li>
          <li>
            Click <strong>Connect Slack</strong> and approve the Crolyo app for your Slack workspace.
          </li>
          <li>
            You&apos;re sent back to the dashboard to choose a channel. Pick the channel visitor chats should go to
            and click <strong>Save channel</strong>.
          </li>
        </ol>
        <p>
          When the status shows <strong>Connected</strong>, new visitor chats are posted to that channel.
        </p>
      </DocSection>

      <DocSection id="channels" title="Choosing a channel">
        <ul>
          <li>Public channels are listed straight away, and Crolyo joins the one you pick.</li>
          <li>
            Private channels only appear after you invite the app. In the channel, type <code>/invite @Crolyo</code>,
            then refresh the channel list.
          </li>
          <li>
            If Crolyo can&apos;t join the channel, the dashboard asks you to invite it with{" "}
            <code>/invite @Crolyo</code>. Until you do, your replies won&apos;t reach visitors.
          </li>
        </ul>
      </DocSection>

      <DocSection id="replying" title="Replying to visitors">
        <p>
          Each visitor conversation becomes its own thread in the channel. The visitor&apos;s messages are posted in
          that thread as they arrive.
        </p>
        <p>
          To answer, <strong>reply in the thread</strong>. Your reply appears in the visitor&apos;s chat widget in
          real time. Messages posted in the channel itself, outside a conversation thread, aren&apos;t sent to
          visitors. You can reply from Slack on desktop or mobile.
        </p>
        <p>
          If the <Link href="/docs/ai-handoff">AI agent</Link> is on, the thread is created when the agent hands
          the chat to your team, and it starts with the reason, a summary and the conversation so far.
        </p>
      </DocSection>

      <DocSection id="multiple-sites" title="Using Slack with several sites">
        <p>
          You only connect a workspace once. When you set up another site, choose <strong>Use</strong> next to the
          workspace&apos;s name and pick a channel, or connect a different workspace.
        </p>
        <p>
          We suggest one channel per site, but sites can share a channel. Every thread starts with the name of the
          site the chat came from, and replies only go to that visitor.
        </p>
      </DocSection>

      <DocSection id="change-or-disconnect" title="Change the channel or disconnect">
        <ul>
          <li>
            To send chats somewhere else, click <strong>Change channel</strong> on the Slack tab.
          </li>
          <li>
            To use a different workspace, click <strong>Change workspace</strong>, then pick a channel in it.
          </li>
          <li>
            Chats that are already open stay in the thread they started in. Only new chats go to the new channel.
          </li>
          <li>
            To disconnect one site, click <strong>Disconnect this site</strong>. Its visitor messages stop reaching
            Slack, and your other sites carry on as before.
          </li>
          <li>
            To remove a workspace from all your sites, go to <strong>Settings</strong> and click{" "}
            <strong>Remove workspace</strong>. This also uninstalls Crolyo from Slack, unless another Crolyo account
            uses the same workspace.
          </li>
        </ul>
      </DocSection>
    </>
  );
}
