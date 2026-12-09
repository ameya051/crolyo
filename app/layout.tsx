import type { Metadata } from "next";
import { DM_Sans } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { SITE_DESCRIPTION, SITE_TITLE } from "@/lib/site-config";

// Used for both headings and body text. Variable font, weights 100–1000.
const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans" });

export const metadata: Metadata = {
  metadataBase: new URL("https://crolyo.ameyashr.in"),
  // No root canonical on purpose: metadata merges shallowly, so every route
  // without its own canonical (auth, dashboard, 404s) would point at "/".
  // Each public page sets alternates.canonical itself.
  title: {
    default: SITE_TITLE,
    template: "%s | Crolyo",
  },
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "Crolyo",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      {
        // Bump ?v= whenever the image changes: social platforms cache previews by URL.
        url: "/opengraph-image.png?v=2",
        width: 1200,
        height: 630,
        alt: "Crolyo: live chat for teams who live in Slack",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ["/opengraph-image.png?v=2"],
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
