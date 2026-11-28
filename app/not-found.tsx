import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/app/components/site-header";
import { SiteFooter } from "@/app/components/site-footer";
import { primaryCta, secondaryCta } from "@/app/components/styles";

// Without its own title a 404 inherits the homepage title, which search engines read
// as a duplicate of the homepage.
export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col border-x border-border">
      <SiteHeader />
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-24 text-center">
        <p className="font-mono text-sm font-medium uppercase text-brand">404</p>
        <h1 className="font-display text-4xl font-light tracking-[-0.02em] sm:text-5xl">Page not found</h1>
        <p className="max-w-md text-muted-foreground">That page doesn&apos;t exist or has moved.</p>
        <div className="flex flex-col items-center gap-3 sm:flex-row">
          <Link href="/" className={primaryCta}>
            Go to the homepage
          </Link>
          <Link href="/pricing" className={secondaryCta}>
            See pricing
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
