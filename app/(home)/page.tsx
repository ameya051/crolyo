import type { Metadata } from "next";
import { SiteHeader } from "@/app/components/site-header";
import { JsonLd } from "@/app/components/json-ld";
import { INTERVALS, PLANS, PRICE_CURRENCY } from "@/app/(marketing)/pricing/plans";
import { PRODUCT_DEFINITION, SITE_NAME, SITE_URL } from "@/lib/site-config";
import { Hero } from "./_components/hero";
import { ScrollStatement } from "./_components/scroll-statement";
import { AiAgent } from "./_components/ai-agent";
import { Features } from "./_components/features";
import { HowItWorks } from "./_components/how-it-works";
import { PricingTeaser } from "./_components/pricing-teaser";
import { FinalCta } from "./_components/final-cta";
import { HomeFooter } from "./_components/home-footer";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: SITE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/opengraph-image.png`,
    },
    {
      "@type": "SoftwareApplication",
      name: SITE_NAME,
      url: SITE_URL,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description: PRODUCT_DEFINITION,
      offers: INTERVALS.map((interval) => ({
        "@type": "Offer",
        name: PLANS[interval].label,
        price: String(PLANS[interval].amount),
        priceCurrency: PRICE_CURRENCY,
      })),
    },
  ],
};

/*
 * The homepage lives outside app/(marketing) so it isn't wrapped in that group's
 * ruled column: its sections run edge to edge and centre their own content.
 */
export default function Home() {
  return (
    <>
      <JsonLd data={jsonLd} />
      <SiteHeader />
      <main className="flex flex-col">
        <Hero />

        <section className="mx-auto max-w-5xl px-5 py-28 md:px-6 md:py-44">
          <ScrollStatement
            className="text-[32px] font-semibold leading-[1.12] tracking-[-0.03em] text-foreground sm:text-5xl md:text-6xl"
            text="A visitor asks a question. It lands in Slack as a thread. You reply from wherever you are, and they see it instantly. No new inbox to check. No lead left waiting."
          />
        </section>

        <AiAgent />
        <Features />
        <HowItWorks />
        <PricingTeaser />
        <FinalCta />
      </main>
      <HomeFooter />
    </>
  );
}
