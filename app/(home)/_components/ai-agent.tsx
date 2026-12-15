import type { ReactNode } from "react";
import { ChatWidgetMock, KnowledgeMock, SlackThreadMock } from "@/app/components/mockups";
import { displayHeading, sectionLead } from "@/app/components/styles";
import { Reveal } from "./reveal";

const stages: { step: string; title: string; description: string; visual: ReactNode }[] = [
  {
    step: "01",
    title: "Learns your business.",
    description: "Add URLs to crawl, upload files or paste text. URL sources re-sync on a schedule.",
    visual: <KnowledgeMock className="w-full" />,
  },
  {
    step: "02",
    title: "Answers right away.",
    description: "Visitors get a reply in seconds, drawn only from what is in your knowledge base.",
    visual: (
      <ChatWidgetMock
        messages={[
          { from: "visitor", text: "Can I get a refund after 10 days?" },
          { from: "team", label: "AI agent", text: "Yes. Refunds are available within 14 days of purchase." },
        ]}
      />
    ),
  },
  {
    step: "03",
    title: "Knows when to hand off.",
    description: "When the agent can't help, the conversation goes to Slack for a person to pick up.",
    visual: (
      <SlackThreadMock
        messages={[
          {
            author: "Crolyo",
            app: true,
            text: (
              <>
                <span className="text-[#ababad]">Escalated by AI agent:</span> Visitor is asking for a custom
                enterprise quote.
              </>
            ),
          },
          { author: "You", text: "Happy to help! How many seats do you need?" },
        ]}
      />
    ),
  },
];

/* Always dark, whatever the theme: the .dark class flips the tokens for everything inside. */
export function AiAgent() {
  return (
    <section id="ai-agent" className="dark scroll-mt-12 bg-black text-foreground">
      <div className="mx-auto max-w-6xl px-5 py-24 md:px-6 md:py-36">
        <Reveal className="mx-auto max-w-5xl text-center">
          <p className="mb-4 text-lg font-semibold text-brand">AI agent</p>
          <h2 className={displayHeading}>
            Answers in seconds.
            <br />
            <span className="text-gradient-brand">Hands off when it should.</span>
          </h2>
          <p className={`${sectionLead} mx-auto mt-6 max-w-2xl`}>
            The agent handles the routine questions from your docs, so your team only sees the ones that need a person.
          </p>
        </Reveal>

        <div className="mt-16 grid gap-4 md:mt-24 lg:grid-cols-3">
          {stages.map((stage, i) => (
            <Reveal key={stage.step} delay={i * 0.12} className="h-full">
              <div className="flex h-full flex-col gap-8 overflow-hidden rounded-[1.75rem] border border-white/10 bg-[#111113] p-6 md:p-8">
                <div className="flex flex-col gap-2">
                  <span className="font-mono text-sm text-brand">{stage.step}</span>
                  <h3 className="text-2xl font-semibold tracking-[-0.02em]">{stage.title}</h3>
                  <p className="text-base leading-relaxed text-muted-foreground">{stage.description}</p>
                </div>
                <div className="mt-auto flex justify-center">{stage.visual}</div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
