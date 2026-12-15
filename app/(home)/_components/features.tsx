import type { ReactNode } from "react";
import { Code, UserRound, Zap } from "lucide-react";
import { KnowledgeMock, PhoneMock, SitesMock, SlackThreadMock } from "@/app/components/mockups";
import { displayHeading, tileEyebrow } from "@/app/components/styles";
import { Reveal } from "./reveal";

function Tile({
  className = "",
  delay = 0,
  children,
}: {
  className?: string;
  delay?: number;
  children: ReactNode;
}) {
  return (
    <Reveal delay={delay} className={className}>
      <div className="flex h-full flex-col overflow-hidden rounded-[1.75rem] bg-tile p-7 md:p-9">{children}</div>
    </Reveal>
  );
}

function TileText({ eyebrow, title, children }: { eyebrow?: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      {eyebrow && <p className={tileEyebrow}>{eyebrow}</p>}
      <h3 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground md:text-[28px]">
        {title}
      </h3>
      {children && <p className="text-base leading-relaxed text-muted-foreground">{children}</p>}
    </div>
  );
}

const smallTiles = [
  {
    icon: UserRound,
    title: "No sign-up for visitors.",
    body: "They open the widget and type. That's it.",
  },
  {
    icon: Code,
    title: "Works with any stack.",
    body: "One script tag fits any site, with native Next.js support.",
  },
  {
    icon: Zap,
    title: "Real-time, both ways.",
    body: "Messages move between the widget and Slack as they're sent.",
  },
];

export function Features() {
  return (
    <section id="features" className="scroll-mt-12">
      <div className="mx-auto max-w-6xl px-4 py-24 md:px-6 md:py-36">
        <Reveal className="mx-auto mb-14 max-w-3xl text-center md:mb-20">
          <h2 className={displayHeading}>
            Everything you need.
            <br />
            <span className="text-muted-foreground">Nothing you don&apos;t.</span>
          </h2>
        </Reveal>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-6">
          {/* Slack threads */}
          <Tile className="md:col-span-4">
            <TileText eyebrow="Slack threads" title="Every chat is a thread in your channel.">
              Reply in the thread and it reaches the visitor. Your team already knows how to use it.
            </TileText>
            <div className="mt-10 flex justify-center md:justify-end">
              <SlackThreadMock />
            </div>
          </Tile>

          {/* Mobile */}
          <Tile className="md:col-span-2 md:row-span-2" delay={0.1}>
            <TileText eyebrow="Mobile" title="Reply from your pocket.">
              No extra app. Answer from Slack on your phone, wherever you are.
            </TileText>
            <div className="mt-10 flex flex-1 items-end justify-center">
              <PhoneMock />
            </div>
          </Tile>

          {/* Widget size */}
          <Tile className="md:col-span-2">
            <p className={tileEyebrow}>Widget</p>
            <p className="text-gradient-brand mt-3 text-7xl font-semibold tracking-[-0.05em] md:text-8xl">~25 KB</p>
            <p className="mt-auto pt-6 text-base leading-relaxed text-muted-foreground">
              Light enough that your page speed won&apos;t notice.
            </p>
          </Tile>

          {/* Install */}
          <Tile className="md:col-span-2" delay={0.1}>
            <p className={tileEyebrow}>Install</p>
            <p className="mt-3 text-7xl font-semibold tracking-[-0.05em] text-foreground md:text-8xl">
              1<span className="text-4xl tracking-[-0.03em] md:text-5xl"> tag</span>
            </p>
            <p className="mt-auto pt-6 text-base leading-relaxed text-muted-foreground">
              Paste one script before the closing body tag. Done.
            </p>
          </Tile>

          {/* Knowledge base */}
          <Tile className="md:col-span-3">
            <TileText eyebrow="Knowledge base" title="Teach it with URLs, files and text.">
              The AI agent only answers from what you give it.
            </TileText>
            <div className="mt-10 flex justify-center">
              <KnowledgeMock className="w-full max-w-[440px]" />
            </div>
          </Tile>

          {/* Multi-site */}
          <Tile className="md:col-span-3" delay={0.1}>
            <TileText eyebrow="Multi-site" title="Many sites. One dashboard.">
              Each site gets its own widget, knowledge base and Slack channel.
            </TileText>
            <div className="mt-10 flex justify-center">
              <SitesMock className="w-full max-w-[440px]" />
            </div>
          </Tile>

          {smallTiles.map((tile, i) => (
            <Tile key={tile.title} className="md:col-span-2" delay={i * 0.08}>
              <tile.icon className="size-7 text-brand" strokeWidth={1.75} aria-hidden="true" />
              <h3 className="mt-6 text-xl font-semibold tracking-[-0.02em] text-foreground">{tile.title}</h3>
              <p className="mt-1.5 text-base leading-relaxed text-muted-foreground">{tile.body}</p>
            </Tile>
          ))}
        </div>
      </div>
    </section>
  );
}
