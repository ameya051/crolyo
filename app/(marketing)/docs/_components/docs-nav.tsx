"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";
import type { DocPage } from "@/app/(marketing)/docs/_lib/pages";

/** Client only for the active state; the links themselves are in the server HTML. */
export function DocsNav({ pages }: { pages: readonly DocPage[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Docs">
      <ul className="flex flex-col gap-1">
        {pages.map((page) => {
          const active = pathname === page.href;
          return (
            <li key={page.href}>
              <Link
                href={page.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "block rounded-lg px-3 py-1.5 text-sm transition-colors hover:bg-muted hover:text-foreground",
                  active ? "bg-muted font-medium text-foreground" : "text-muted-foreground"
                )}
              >
                {page.navLabel}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
