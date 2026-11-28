import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/app/components/site-header";
import { SiteFooter } from "@/app/components/site-footer";
import { buttonVariants } from "@/components/ui/button";
import { JsonLd } from "@/app/components/json-ld";
import { FAQ, FEATURES, INTERVALS, PLAN_NAME, PLANS, formatPrice } from "./plans";

export const metadata: Metadata = {
  title: "Pricing",
  alternates: { canonical: "/pricing" },
  description: `One simple plan. ${formatPrice(PLANS.monthly)}/month or ${formatPrice(PLANS.annual)}/year, with a 14-day free trial and no card required.`,
};

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: { "@type": "Answer", text: item.a },
  })),
};

export default function PricingPage() {
  return (
    <>
      <JsonLd data={faqJsonLd} />
      <SiteHeader />
      <main className="flex flex-col">
        <section className="pt-28 sm:pt-36 pb-12 sm:pb-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 text-center">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-muted/50 border border-border mb-6">
              <span className="w-1.5 h-1.5 rounded-full bg-slack-green animate-pulse" />
              <span className="text-xs font-medium text-muted-foreground tracking-wide">
                14-day free trial &middot; No card required
              </span>
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.08]">
              Simple pricing. One plan.
            </h1>
            <p className="mt-6 text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
              Everything in {PLAN_NAME}, for every site. Pay monthly or save with an annual plan.
            </p>
          </div>
        </section>

        <section className="pb-20 sm:pb-24">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 grid gap-6 md:grid-cols-2">
            {INTERVALS.map((interval) => {
              const plan = PLANS[interval];
              const featured = interval === "annual";
              return (
                <div
                  key={interval}
                  className={`relative flex flex-col rounded-2xl border p-8 bg-surface/40 ${
                    featured ? "border-brand shadow-xl" : "border-border/60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold">{plan.label}</h2>
                    {plan.note && (
                      <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-brand/10 text-brand">
                        {plan.note}
                      </span>
                    )}
                  </div>
                  <p className="mt-6 flex items-baseline gap-1">
                    <span className="text-5xl font-bold tracking-tight">{formatPrice(plan)}</span>
                    <span className="text-muted-foreground">/ {plan.period}</span>
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Billed {interval === "annual" ? "yearly" : "monthly"}. Cancel any time.
                  </p>
                  <ul className="mt-8 space-y-3 text-sm text-foreground/80 flex-1">
                    {FEATURES.map((f) => (
                      <li key={f} className="flex gap-3">
                        <svg className="w-5 h-5 shrink-0 text-slack-green" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                        {f}
                      </li>
                    ))}
                  </ul>
                  <Link
                    href="/signup"
                    className={buttonVariants({
                      variant: featured ? "default" : "outline",
                      className: `mt-8 h-11 w-full text-sm font-medium ${featured ? "bg-brand text-white hover:bg-brand/90" : ""}`,
                    })}
                  >
                    Start 14-day free trial
                  </Link>
                </div>
              );
            })}
          </div>
          <p className="mt-6 text-center text-sm text-muted-foreground px-4">
            Prices in USD. Applicable taxes are calculated at checkout.
          </p>
        </section>

        <section className="pb-24 sm:pb-32">
          <div className="max-w-3xl mx-auto px-4 sm:px-6">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-8">
              Billing questions
            </h2>
            <div className="divide-y divide-border/60 border-y border-border/60">
              {FAQ.map((item) => (
                <div key={item.q} className="py-6">
                  <h3 className="font-semibold text-foreground">{item.q}</h3>
                  <p className="mt-2 text-foreground/80 leading-relaxed">
                    {item.a}{" "}
                    {item.link && (
                      <Link href={item.link.href} className="text-brand underline-offset-4 hover:underline">
                        {item.link.label}
                      </Link>
                    )}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
