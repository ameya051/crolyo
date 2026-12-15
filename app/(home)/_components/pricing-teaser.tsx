import Link from "next/link";
import { Check } from "lucide-react";
import { FEATURES, PLANS, formatPrice } from "@/app/(marketing)/pricing/plans";
import { chevronLink, displayHeading, pillPrimary } from "@/app/components/styles";
import { Reveal } from "./reveal";

export function PricingTeaser() {
  const monthly = PLANS.monthly;
  const annual = PLANS.annual;

  return (
    <section id="pricing" className="scroll-mt-12">
      <div className="mx-auto max-w-5xl px-5 py-24 md:px-6 md:py-36">
        <Reveal className="text-center">
          <p className="mb-4 text-lg font-semibold text-brand">Pricing</p>
          <h2 className={displayHeading}>
            One plan.
            <br />
            Everything included.
          </h2>
          <p className="mt-10 flex items-baseline justify-center gap-1">
            <span className="text-7xl font-semibold tracking-[-0.05em] text-foreground md:text-8xl">
              {formatPrice(monthly)}
            </span>
            <span className="text-xl text-muted-foreground">/{monthly.period}</span>
          </p>
          <p className="mt-3 text-lg text-muted-foreground">
            or {formatPrice(annual)} a {annual.period}
            {annual.note ? `, with ${annual.note}` : ""}.
          </p>
          <div className="mt-9 flex flex-col items-center justify-center gap-5 sm:flex-row sm:gap-7">
            <Link href="/signup" className={pillPrimary}>
              Start your free trial
            </Link>
            <Link href="/pricing" className={chevronLink}>
              See pricing details <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">›</span>
            </Link>
          </div>
        </Reveal>

        <Reveal delay={0.1}>
          <ul className="mx-auto mt-16 grid max-w-3xl gap-x-10 gap-y-4 border-t border-border pt-10 sm:grid-cols-2">
            {FEATURES.map((feature) => (
              <li key={feature} className="flex items-start gap-3 text-[15px] leading-snug text-foreground">
                <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden="true" />
                {feature}
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </section>
  );
}
