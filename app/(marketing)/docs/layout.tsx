import { SiteHeader } from "@/app/components/site-header";
import { SiteFooter } from "@/app/components/site-footer";
import { DocsNav } from "@/app/(marketing)/docs/_components/docs-nav";
import { DOCS_PAGES } from "@/app/(marketing)/docs/_lib/pages";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <div className="flex flex-1 flex-col md:flex-row">
        <aside className="border-b border-border px-4 py-6 md:w-60 md:shrink-0 md:border-b-0 md:border-r md:px-4 md:py-10">
          <p className="mb-3 px-3 tracking-wide text-xs font-medium uppercase text-muted-foreground">Docs</p>
          <div className="md:sticky md:top-24">
            <DocsNav pages={DOCS_PAGES} />
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-10 md:px-10 md:py-14">
          <article className="max-w-3xl">{children}</article>
        </main>
      </div>
      <SiteFooter />
    </>
  );
}
