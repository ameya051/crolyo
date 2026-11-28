# Review: `seo-fixes` vs `main`

Reviewed 28 Nov 2026. Covers the 9 commits on `seo-fixes` plus the uncommitted working-tree changes.

## Verdict

The committed SEO work (robots, sitemap, canonicals, JSON-LD, llms.txt, docs) is solid and builds cleanly. Fix the three items under "Must fix" before merging.

## Checks run

| Check | Result |
| --- | --- |
| `bunx tsc --noEmit` | Passes |
| `bunx next build` | Passes. `/robots.txt`, `/sitemap.xml`, `/llms.txt`, all six `/docs` pages and the 404 page are generated as static. |
| `bun run lint` | One error, in `components/dashboard/sites-provider.tsx:52` (`react-hooks/set-state-in-effect`). The file is the same on `main`, so this branch didn't cause it. |

## Must fix before production

### 1. Keep three untracked files out of the commit

| File | Problem |
| --- | --- |
| `public/Onvo Brand Identity Showcase.png` | Belongs to another brand. Anything in `public/` gets a public URL on the production domain. |
| `public/logo_revised.png` | Not used anywhere in the code. |
| `crolyo-seo-tasks-for-coding-agent.md` | The SEO task brief for the agent. It isn't served, but it doesn't belong in the repo. |
| `seo-branch-review.md` | This file. |

Don't stage these files, or add them to `.gitignore` before running `git add .`.

### 2. The site says the AI agent is live, but other pages say it isn't out yet

**These say it works today:**

- `PRODUCT_DEFINITION` and `SITE_DESCRIPTION` in `lib/site-config.ts` ("with an AI agent that handles the routine ones for you"). They feed the meta description, the Open Graph and Twitter descriptions, the homepage JSON-LD, llms.txt and `/docs`.
- The hero subtitle in `app/components/HeroSection.tsx`.
- The "New: Crolyo can now answer from your docs" announcement at the top of the homepage (`HeroSection.tsx`).

**These say it's coming soon:**

- `/docs/knowledge-base` and `/docs/ai-handoff`, which show a "Coming soon" notice.
- The features list on the pricing page (`app/(marketing)/pricing/plans.ts`).
- llms.txt ("AI agent (coming soon, opt-in)").
- The dashboard's Knowledge tab, which is marked "Soon" (`components/dashboard/site-detail-client.tsx:44`).

Search engines and AI crawlers will show the "live" wording. Either reword the shared copy and the hero to say "coming soon", or ship the feature before merging.

### 3. Check the font changes before committing them

The working tree replaces Geist, Geist Mono and Fraunces with DM Sans for headings and body text (`app/layout.tsx`, `app/globals.css`). `font-mono` now falls back to the system monospace font. The diff also drops `font-mono` from places where monospace helped:

- The domain inputs (`app/(protected)/sites/new/page.tsx`, `components/dashboard/tab-site-settings.tsx`).
- The allowed-domains textarea (`tab-site-settings.tsx`).
- The hex colour inputs (`sites/new/page.tsx`, `components/dashboard/tab-widget.tsx`).
- The knowledge source URLs (`components/dashboard/knowledge/sources-card.tsx`).
- The stat card numbers (`components/dashboard/stat-card.tsx`).

The dev server didn't pick up the `globals.css` changes, so none of this has been seen in a browser. Restart the dev server, look at the marketing pages and the dashboard, and decide whether those fields should stay monospace.

## Already on `main`

- **The "Forgot password" page doesn't exist.** The "Forgot?" link in `app/(auth)/signin/page.tsx:118` points to `/forgot-password`, which the build doesn't generate, so it returns a 404.
- **The public contact address is a personal Gmail.** `CONTACT_EMAIL` in `lib/site-config.ts` is shown on the legal pages and in llms.txt. The old `public/llms.txt` had it too. A domain address would be better before you get real traffic.

## Minor

- **Sitemap dates:** `app/sitemap.ts` sets `lastModified: new Date()`, so every deploy marks every page as changed. Google ignores `lastmod` values that are always new. Leave it out or use real dates.
- **Social titles:** the Open Graph and Twitter titles in `app/layout.tsx` still read "Crolyo - Slack-Native Live Chat for Your Website". The `<title>` now reads "Crolyo: Slack-native live chat for your website".
- **JSON-LD logo:** the `Organization` logo in `app/(marketing)/page.tsx` uses the 1200×630 OG image. Google expects a roughly square logo, so `/logo.png` or `/icon.png` would fit better.
- **Sign-in and sign-up pages:** `robots.txt` blocks `/signin` and `/signup`, but the pages have no `noindex`. If someone links to them, Google can still list the bare URLs. Adding `robots: { index: false }` to the metadata in `app/(auth)/layout.tsx` would stop that.

## What the branch changes

- **Crawler files:**
  - `app/robots.ts` blocks the dashboard, API and auth routes, for all crawlers and for the named AI crawlers.
  - `app/sitemap.ts` lists the marketing and docs pages.
  - `app/llms.txt/route.ts` builds llms.txt from shared constants and replaces `public/llms.txt`.
- **Metadata:**
  - Each public page has its own canonical URL. The root layout has none on purpose.
  - Titles use the template `%s | Crolyo`.
  - One shared `SITE_DESCRIPTION` is used for the meta, Open Graph and Twitter descriptions.
- **Structured data:**
  - The homepage has `Organization` and `SoftwareApplication` JSON-LD, with offers taken from `pricing/plans.ts`.
  - The pricing page has `FAQPage` JSON-LD.
  - Both go through `app/components/json-ld.tsx`, which escapes `<`.
- **Shared constants:**
  - `lib/site-config.ts` holds `SITE_URL`, `SITE_NAME`, `PRODUCT_DEFINITION`, `SITE_DESCRIPTION` and `CONTACT_EMAIL`.
  - `pricing/plans.ts` holds the plans, FAQ and features list.
- **Docs:** six pages under `/docs`, driven by the list in `docs/_lib/pages.ts`. That list also feeds the sidebar, the sitemap and llms.txt. The embed snippet in the docs matches the one the dashboard gives out.
- **Navigation:**
  - The header and footer now link to Pricing and the refund policy.
  - The broken `/trust` link is gone.
  - There is a custom 404 page.
- **Uncommitted UI changes:**
  - The font swap described above.
  - `font-light` headings changed to `font-medium`.
  - `font-mono` labels changed to `tracking-wide`.
  - The showcase tab titles are no longer all caps.
