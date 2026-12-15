import Link from "next/link";
import { chevronLink, pillPrimary } from "@/app/components/styles";
import { Reveal } from "./reveal";

export function FinalCta() {
  return (
    <section className="px-4 pb-24 md:px-6 md:pb-32">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[2rem] bg-tile px-6 py-24 text-center md:rounded-[2.5rem] md:py-32">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1/2 left-1/2 h-full w-[80%] -translate-x-1/2 rounded-full bg-brand/30 blur-[120px]"
        />
        <Reveal className="relative">
          <h2 className="text-5xl font-semibold leading-[1.02] tracking-[-0.045em] text-foreground sm:text-7xl lg:text-[88px]">
            Never miss
            <br />a visitor <span className="text-gradient-brand">again.</span>
          </h2>
          <p className="mx-auto mt-6 max-w-xl text-lg text-muted-foreground md:text-xl">
            Create a site, paste the snippet, connect Slack. Your first conversation is a few minutes away.
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-5 sm:flex-row sm:gap-7">
            <Link href="/signup" className={pillPrimary}>
              Get started free
            </Link>
            <Link href="/signin" className={chevronLink}>
              Log in <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">›</span>
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
