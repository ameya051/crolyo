import Link from "next/link";

import { ComingSoon, DocHeader, DocSection } from "@/app/(marketing)/docs/_components/doc";
import { docMetadata } from "@/app/(marketing)/docs/_lib/pages";
import { ESCALATION_REASON_LABELS, HANDOFF_MESSAGE } from "@/lib/escalation";

export const metadata = docMetadata("/docs/ai-handoff");

export default function AiHandoffPage() {
  return (
    <>
      <DocHeader href="/docs/ai-handoff" />

      <ComingSoon>
        The AI agent is being rolled out alongside the <Link href="/docs/knowledge-base">knowledge base</Link>. It
        will be off by default, and only answers visitors on sites where you turn it on.
      </ComingSoon>

      <DocSection id="turning-it-on" title="Turning the agent on">
        <p>
          The agent is opt-in for each site. Once it&apos;s on, new chats on that site are answered by the agent
          first. You can also give it instructions of up to 2,000 characters, for example &quot;Keep a friendly,
          casual tone. Always hand off questions about enterprise pricing.&quot;
        </p>
        <p>
          With the agent off, every chat goes straight to your Slack channel, as described in{" "}
          <Link href="/docs/slack">Connect Slack</Link>.
        </p>
      </DocSection>

      <DocSection id="how-it-answers" title="How the agent answers">
        <ul>
          <li>
            For each visitor message, the agent looks up the most relevant parts of your knowledge base and replies
            using only that content. It doesn&apos;t make up policies, prices, dates, links or contact details.
          </li>
          <li>Replies are short and plain, in the visitor&apos;s language.</li>
          <li>
            It speaks for your team as &quot;we&quot;. If a visitor sincerely asks whether they&apos;re talking to a
            person or an AI, it answers honestly and offers to bring in a person.
          </li>
          <li>
            If the visitor sends several messages quickly, the agent answers the latest one with the whole
            conversation in view.
          </li>
        </ul>
      </DocSection>

      <DocSection id="when-it-hands-off" title="When it hands off to Slack">
        <p>The agent hands the chat to your team when any of these applies:</p>
        <ul>
          <li>
            <strong>{ESCALATION_REASON_LABELS.visitor_requested}.</strong> The visitor asks for a person, an agent
            or the team, in any wording or language.
          </li>
          <li>
            <strong>{ESCALATION_REASON_LABELS.high_risk}.</strong> For example, billing disputes or refunds on their
            own account, account access or security problems, legal questions, privacy or data deletion requests,
            safety concerns, a visitor who is clearly upset, or anything that needs someone to look up or change their
            account.
          </li>
          <li>
            <strong>{ESCALATION_REASON_LABELS.unanswerable}.</strong> The knowledge base doesn&apos;t contain what
            it needs to answer correctly and completely.
          </li>
          <li>
            <strong>{ESCALATION_REASON_LABELS.agent_error}.</strong> If the agent fails for any reason, the chat goes
            to your team rather than leaving the visitor waiting.
          </li>
        </ul>
        <p>
          General policy questions that your knowledge base covers, such as &quot;what is your refund policy?&quot;,
          are answered directly.
        </p>
      </DocSection>

      <DocSection id="what-happens" title="What happens at hand-off">
        <ol>
          <li>
            The visitor is told a teammate will take over, for example: &quot;{HANDOFF_MESSAGE}&quot;
          </li>
          <li>
            A new thread opens in your Slack channel. It starts with the reason for the hand-off, a short summary of
            what the visitor needs, and the conversation so far.
          </li>
          <li>
            From then on, the agent stops replying in that chat. Your team replies in the Slack thread and the
            visitor sees the replies in real time.
          </li>
        </ol>
        <p>
          If Slack can&apos;t be reached at that moment, the visitor is asked to send another message shortly, and
          Crolyo tries again to open the thread when they do.
        </p>
      </DocSection>
    </>
  );
}
