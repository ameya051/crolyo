import type { ReactNode } from "react";

import { eyebrow } from "@/app/components/styles";
import { getDocPage, type DocHref } from "@/app/(marketing)/docs/_lib/pages";

/** Page heading and lead paragraph, taken from the docs registry so they match the metadata. */
export function DocHeader({ href }: { href: DocHref }) {
  const page = getDocPage(href);
  return (
    <header className="mb-10">
      <p className={`mb-4 ${eyebrow}`}>Docs</p>
      <h1 className="font-display text-4xl font-medium leading-[1.1] tracking-[-0.02em] sm:text-5xl">{page.title}</h1>
      <p className="mt-5 text-lg leading-relaxed text-muted-foreground">{page.description}</p>
    </header>
  );
}

export function DocSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mb-12 scroll-mt-24">
      <h2 className="mb-4 text-2xl font-bold tracking-tight text-foreground">{title}</h2>
      <div className="space-y-4 leading-relaxed text-foreground/80 [&_a]:text-brand [&_a]:underline-offset-4 [&_a:hover]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-sm [&_li]:pl-1 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-5 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}

export function CodeBlock({ title, children }: { title?: string; children: string }) {
  return (
    <figure className="overflow-hidden rounded-lg border border-border bg-muted/40">
      {title && (
        <figcaption className="border-b border-border px-4 py-2 font-mono text-xs text-muted-foreground">{title}</figcaption>
      )}
      <pre className="overflow-x-auto px-4 py-3.5 text-xs leading-relaxed text-foreground">
        <code className="!bg-transparent !p-0">{children}</code>
      </pre>
    </figure>
  );
}

export function Callout({ label, children }: { label: string; children: ReactNode }) {
  return (
    <aside className="mb-10 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm leading-relaxed text-foreground/80">
      <strong className="font-semibold text-foreground">{label}. </strong>
      {children}
    </aside>
  );
}

export function ComingSoon({ children }: { children: ReactNode }) {
  return <Callout label="Coming soon">{children}</Callout>;
}
