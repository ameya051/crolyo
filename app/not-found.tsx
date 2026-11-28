import type { Metadata } from "next";
import Link from "next/link";

import { SiteHeader } from "@/app/components/site-header";
import { SiteFooter } from "@/app/components/site-footer";
import { eyebrow, primaryCta, secondaryCta } from "@/app/components/styles";

export const metadata: Metadata = {
  title: "Page not found",
};

export default function NotFound() {
  return (
    // Same ruled column as app/(marketing)/layout.tsx, which doesn't wrap the root 404.
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col border-x border-border">
      <SiteHeader />
      <main className="flex flex-1 flex-col items-center gap-6 px-4 pt-24 pb-16 text-center md:px-6">
        <p className={eyebrow}>404</p>
        <h1 className="font-display text-4xl font-medium tracking-[-0.02em] sm:text-5xl">Page not found</h1>
        <p className="max-w-md text-muted-foreground">
          The page you&apos;re looking for doesn&apos;t exist or has moved.
        </p>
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
