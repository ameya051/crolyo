"use client";

import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import Link from "next/link";
import Image from "next/image";

const links = [
  { label: "Features", href: "/#features" },
  { label: "AI agent", href: "/#ai-agent" },
  { label: "Docs", href: "/docs" },
  { label: "Pricing", href: "/pricing" },
];

const navLink = "text-[13px] text-foreground/80 transition-colors hover:text-foreground";

/* Frosted glass bar: translucent background with a blur behind it. */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-50 border-b border-border/60 bg-background/70 backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-4 md:px-6">
        <Link href="/" className="flex items-center gap-1.5 transition-opacity hover:opacity-70">
          <Image src="/logo.png" alt="" width={24} height={24} className="size-6 object-contain" />
          <span className="text-[15px] font-semibold tracking-tight text-foreground">Crolyo</span>
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-8 md:flex">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className={navLink}>
              {link.label}
            </Link>
          ))}
        </nav>

        {/* Desktop actions */}
        <div className="hidden items-center gap-4 md:flex">
          <Link href="/signin" className={navLink}>
            Log in
          </Link>
          <Link
            href="/signup"
            className="inline-flex h-7 items-center rounded-full bg-brand px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-[#ea6a0c]"
          >
            Sign up
          </Link>
        </div>

        {/* Mobile menu */}
        <div className="flex items-center md:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon", className: "h-9 w-9" })}>
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="4" x2="20" y1="9" y2="9" /><line x1="4" x2="20" y1="15" y2="15" /></svg>
              <span className="sr-only">Toggle menu</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[200px]">
              {links.map((link) => (
                <DropdownMenuItem key={link.href}>
                  <Link href={link.href} className="w-full cursor-pointer">
                    {link.label}
                  </Link>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem>
                <Link href="/signin" className="w-full cursor-pointer">Log in</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem>
                <Link href="/signup" className="w-full cursor-pointer font-medium">Sign up</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
