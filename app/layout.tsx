import type { Metadata } from "next";
import { DM_Sans } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { SITE_DESCRIPTION } from "@/lib/site-config";

// Used for both headings and body text. Variable font, weights 100–1000.
const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans" });

export const metadata: Metadata = {
  metadataBase: new URL("https://crolyo.ameyashr.in"),
  // No root canonical on purpose: metadata merges shallowly, so every route
  // without its own canonical (auth, dashboard, 404s) would point at "/".
  // Each public page sets alternates.canonical itself.
  title: {
    default: "Crolyo: Slack-native live chat for your website",
    template: "%s | Crolyo",
  },
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "Crolyo",
    title: "Crolyo - Slack-Native Live Chat for Your Website",
    description: SITE_DESCRIPTION,
    images: [
      {
        url: "/opengraph-image.png",
        width: 1200,
        height: 630,
        alt: "Crolyo — Slack-native live chat for your website",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Crolyo - Slack-Native Live Chat for Your Website",
    description: SITE_DESCRIPTION,
    images: ["/opengraph-image.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${dmSans.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
