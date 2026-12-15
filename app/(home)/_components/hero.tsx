"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import {
  ChatWidgetMock,
  SlackIcon,
  SlackThreadMock,
  type ChatMessage,
  type SlackMessage,
} from "@/app/components/mockups";
import { chevronLink, pillPrimary } from "@/app/components/styles";

/* One conversation, played out step by step on both sides. */
const QUESTION = "Hey! Does this work with Next.js?";
const ANSWER = "Yes, it's one script tag. Works with any framework.";
const FOLLOW_UP = "Perfect, signing up now.";

const LAST_STEP = 4;
/** Ticks to hold the finished conversation before replaying it. */
const HOLD_TICKS = 4;
const TICK_MS = 1500;

function widgetAt(step: number): ChatMessage[] {
  const messages: ChatMessage[] = [{ from: "visitor", text: QUESTION }];
  if (step >= 3) messages.push({ from: "team", text: ANSWER, label: "via Slack" });
  if (step >= 4) messages.push({ from: "visitor", text: FOLLOW_UP });
  return messages;
}

function slackAt(step: number): SlackMessage[] {
  const messages: SlackMessage[] = [];
  if (step >= 1) {
    messages.push({
      author: "Crolyo",
      app: true,
      text: (
        <>
          <span className="text-[#ababad]">Visitor on /pricing:</span> {QUESTION}
        </>
      ),
    });
  }
  if (step >= 2) messages.push({ author: "You", text: ANSWER });
  if (step >= 4) {
    messages.push({
      author: "Crolyo",
      app: true,
      text: (
        <>
          <span className="text-[#ababad]">Visitor:</span> {FOLLOW_UP}
        </>
      ),
    });
  }
  return messages;
}

export function Hero() {
  const reduceMotion = useReducedMotion();
  const [tick, setTick] = useState(0);
  const step = reduceMotion ? LAST_STEP : Math.min(tick, LAST_STEP);

  useEffect(() => {
    if (reduceMotion) return;
    const id = setInterval(() => setTick((t) => (t + 1) % (LAST_STEP + HOLD_TICKS + 1)), TICK_MS);
    return () => clearInterval(id);
  }, [reduceMotion]);

  // The stage settles from a slight tilt as it scrolls into place.
  const stageRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: stageRef, offset: ["start end", "center center"] });
  const scale = useTransform(scrollYProgress, [0, 1], [0.92, 1]);
  const rotateX = useTransform(scrollYProgress, [0, 1], [14, 0]);

  return (
    <section className="relative overflow-hidden">
      <div className="mx-auto flex max-w-5xl flex-col items-center px-5 pt-16 text-center sm:pt-24 md:pt-28">
        <Link
          href="#ai-agent"
          className="animate-in fade-in slide-in-from-bottom-3 duration-700 fill-mode-both mb-6 inline-flex items-center gap-2 rounded-full bg-tile px-4 py-1.5 text-[13px] text-foreground/80 transition-colors hover:text-foreground"
        >
          <span className="font-semibold text-brand">New</span>
          <span>The AI agent now answers from your docs</span>
          <span aria-hidden="true">›</span>
        </Link>

        <h1 className="animate-in fade-in slide-in-from-bottom-4 duration-1000 fill-mode-both delay-100 text-[44px] font-semibold leading-[1.02] tracking-[-0.045em] text-foreground sm:text-7xl lg:text-[96px]">
          Live chat for teams <br className="hidden sm:inline" />
          who live in <span className="text-gradient-brand">Slack.</span>
        </h1>

        <p className="animate-in fade-in slide-in-from-bottom-4 duration-1000 fill-mode-both delay-200 mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl md:text-[22px] md:leading-snug">
          Answer every website visitor from Slack, so no question or lead goes unanswered, with an AI agent that
          handles the routine ones for you.
        </p>

        <div className="animate-in fade-in slide-in-from-bottom-4 duration-1000 fill-mode-both delay-300 mt-9 flex flex-col items-center gap-5 sm:flex-row sm:gap-7">
          <Link href="/signup" className={pillPrimary}>
            Get started free
          </Link>
          <Link href="#how-it-works" className={chevronLink}>
            See how it works <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">›</span>
          </Link>
        </div>
        <p className="animate-in fade-in duration-1000 fill-mode-both delay-500 mt-4 text-[13px] text-muted-foreground">
          14-day free trial. No card required.
        </p>
      </div>

      {/* The stage: the widget on a website, and the same chat in Slack. */}
      <div className="mx-auto mt-14 max-w-6xl px-4 pb-6 [perspective:1600px] md:mt-20 md:px-6">
        <motion.div
          ref={stageRef}
          style={reduceMotion ? undefined : { scale, rotateX, transformOrigin: "50% 0%" }}
          className="relative overflow-hidden rounded-[2rem] bg-tile px-4 py-10 sm:px-10 md:rounded-[2.5rem] md:py-16"
          aria-label="A visitor's question in the chat widget, answered from a Slack thread"
          role="img"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 h-[70%] w-[70%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand/25 blur-[120px]"
          />
          <div className="relative grid items-start justify-items-center gap-8 md:grid-cols-[1fr_auto_1fr] md:gap-6">
            <div className="flex w-full flex-col items-center gap-3">
              <span className="text-xs font-medium text-muted-foreground">On your website</span>
              <ChatWidgetMock messages={widgetAt(step)} typing={step === 2} />
            </div>

            <div aria-hidden="true" className="flex items-center gap-2 self-center md:flex-col">
              <span className="h-px w-10 bg-gradient-to-r from-transparent to-foreground/20 md:h-10 md:w-px md:bg-gradient-to-b" />
              <span className="flex size-11 items-center justify-center rounded-full bg-background shadow-md">
                <SlackIcon className="size-5" />
              </span>
              <span className="h-px w-10 bg-gradient-to-l from-transparent to-foreground/20 md:h-10 md:w-px md:bg-gradient-to-t" />
            </div>

            <div className="flex w-full flex-col items-center gap-3">
              <span className="text-xs font-medium text-muted-foreground">In your Slack</span>
              <SlackThreadMock messages={slackAt(step)} className="min-h-[300px]" />
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
