import Link from "next/link";
import type { ReactNode } from "react";
import { CodeMock, ConnectSlackMock, NewSiteMock } from "@/app/components/mockups";
import { chevronLink, displayHeading, sectionLead } from "@/app/components/styles";
import { Reveal } from "./reveal";

const steps: { number: string; title: string; body: string; visual: ReactNode }[] = [
  {
    number: "1",
    title: "Create a site.",
    body: "Give it a name and add your domain.",
    visual: <NewSiteMock className="w-full" />,
  },
  {
    number: "2",
    title: "Paste one tag.",
    body: "Copy the script from your dashboard and drop it before </body>.",
    visual: <CodeMock className="w-full" />,
  },
  {
    number: "3",
    title: "Connect Slack.",
    body: "Authorize your workspace and pick a channel. Crolyo joins it for you.",
    visual: <ConnectSlackMock className="w-full" />,
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-12 bg-tile">
      <div className="mx-auto max-w-6xl px-4 py-24 md:px-6 md:py-36">
        <Reveal className="mx-auto max-w-4xl text-center">
          <p className="mb-4 text-lg font-semibold text-brand">Setup</p>
          <h2 className={displayHeading}>Live before your coffee cools.</h2>
          <p className={`${sectionLead} mx-auto mt-6 max-w-xl`}>Three steps. About two minutes.</p>
        </Reveal>

        <ol className="mt-16 grid gap-4 md:mt-24 lg:grid-cols-3">
          {steps.map((step, i) => (
            <li key={step.number}>
              <Reveal delay={i * 0.12} className="h-full">
                <div className="flex h-full flex-col gap-8 rounded-[1.75rem] bg-background p-6 md:p-8">
                  <div className="flex flex-col gap-2">
                    <span className="flex size-9 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background">
                      {step.number}
                    </span>
                    <h3 className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-foreground">{step.title}</h3>
                    <p className="text-base leading-relaxed text-muted-foreground">{step.body}</p>
                  </div>
                  <div className="mt-auto">{step.visual}</div>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>

        <div className="mt-12 text-center">
          <Link href="/docs/install" className={chevronLink}>
            Read the install guide <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">›</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
