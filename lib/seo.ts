import type { Metadata } from "next";

/** Public production URL. Keep in step with metadataBase in app/layout.tsx. */
export const SITE_URL = "https://crolyo.ameyashr.in";
export const SITE_NAME = "Crolyo";

export const DEFAULT_TITLE = "Crolyo - Slack-Native Live Chat for Your Website";
export const DEFAULT_DESCRIPTION =
  "Drop a lightweight chat widget on your site. Every visitor message lands in your Slack channel. Reply right there, in real-time.";

const OG_IMAGE = {
  url: "/opengraph-image.png",
  width: 1200,
  height: 630,
  alt: "Crolyo, Slack-native live chat for your website",
};

/**
 * Per-page metadata with a canonical URL and matching Open Graph and Twitter tags.
 * Next.js replaces (not merges) a parent's openGraph/twitter objects, so every page
 * needs its own full set or it inherits the homepage's title and description.
 */
export function pageMetadata({
  title,
  description = DEFAULT_DESCRIPTION,
  path,
}: {
  title?: string;
  description?: string;
  path: string;
}): Metadata {
  const fullTitle = title ? `${title} | ${SITE_NAME}` : DEFAULT_TITLE;
  return {
    ...(title ? { title } : {}),
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      url: path,
      title: fullTitle,
      description,
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [OG_IMAGE.url],
    },
  };
}

const ORGANIZATION_ID = `${SITE_URL}/#organization`;

export const organizationSchema = {
  "@type": "Organization",
  "@id": ORGANIZATION_ID,
  name: SITE_NAME,
  url: SITE_URL,
  logo: `${SITE_URL}/logo.png`,
};

/** Display prices for structured data. Keep in sync with the plans on /pricing. */
export const softwareApplicationSchema = {
  "@type": "SoftwareApplication",
  "@id": `${SITE_URL}/#software`,
  name: SITE_NAME,
  url: SITE_URL,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  description:
    "Crolyo is a lightweight live chat widget for websites. Every visitor conversation opens as a Slack thread, and your team replies from Slack on desktop or mobile.",
  publisher: { "@id": ORGANIZATION_ID },
  offers: [
    { "@type": "Offer", name: "Monthly", price: "8", priceCurrency: "USD", url: `${SITE_URL}/pricing` },
    { "@type": "Offer", name: "Annual", price: "80", priceCurrency: "USD", url: `${SITE_URL}/pricing` },
  ],
};
