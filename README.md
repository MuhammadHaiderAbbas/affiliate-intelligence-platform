# Affiliate Intelligence

An AI-assisted affiliate research platform. Agents discover products, collect
evidence, verify claims, score opportunities and draft reviews; deterministic
code decides what is good enough to publish. Everything runs on free tiers.

| Part | What it is | Runs on (free) |
| --- | --- | --- |
| `apps/public` | Public website (Astro, static) | Cloudflare Pages, `*.pages.dev` |
| `apps/admin` | Staff dashboard (React + Vite) | Cloudflare Pages, `*.pages.dev` |
| `supabase/migrations` | Postgres schema, row level security, job queue, scheduling | Supabase Free |
| `supabase/functions` | Edge Functions: job worker, agents, click tracking | Supabase Free |
| `packages/shared` | Formatting, routes and safe Markdown shared by both apps | – |
| `packages/article-engine` | AI articles: Claude writes, reviews and publishes 2 a day ([docs](docs/AI_ARTICLES.md)) | GitHub Actions |
| `.github/workflows` | CI, deploys, health check | GitHub Actions |

It is an affiliate storefront: no memberships or payments. Products, categories,
retailers, affiliate links and prices are managed on the dashboard's Products,
Categories and Retailers & links pages. AI and search default to **offline mock
providers**, so the whole pipeline runs without any API key; free tiers of
Gemini, Groq, OpenRouter, Tavily, Brave or a self-hosted SearXNG can be
switched on later.

## Quick start (no accounts needed)

```bash
corepack enable
pnpm install
pnpm dev:public        # http://127.0.0.1:4321 with demo content
```

Everything else:

```bash
pnpm lint && pnpm typecheck && pnpm test   # ESLint, TypeScript, Vitest
pnpm build && pnpm test:e2e                # production builds + Playwright
pnpm functions:check                       # Deno type-check of Edge Functions
pnpm db:start && pnpm db:test              # local Supabase (Docker) + pgTAP
```

To put it online for free, follow **[docs/FREE_SETUP.md](docs/FREE_SETUP.md)**.
How it works: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**. Security
model: **[SECURITY.md](SECURITY.md)**.

## How content gets published

1. **Discovery** (staff-started or scheduled) searches for products and asks
   the model to extract candidates; code de-duplicates them.
2. **Research** stores search results as evidence; **verification** asks the
   model which claims the evidence supports. Evidence IDs the model invents
   are discarded, and code computes the confidence.
3. **Scoring** is plain arithmetic over demand, commission, confidence,
   evidence and competition; no model is involved.
4. **Editorial** drafts a review that may only cite verified evidence, and
   always starts with the affiliate disclosure.
5. The **quality gate** runs deterministic rules (disclosure, verified sources,
   independent domains, confidence, banned claims, https links, no mock
   evidence...). Mandatory rules cannot be switched off, even from the database.
6. The **publication controller** re-checks everything, publishes, and asks
   GitHub Actions to rebuild the static site. Auto-publishing is off by
   default: a staff member requests publication from the dashboard.

## Status and limits

- The legal pages (privacy, cookies, terms, affiliate disclosure) are
  **templates**. Have them reviewed before you take real customers.
- The brand "Affiliate Intelligence" is a placeholder.
- The live site is https://familyhaven.online/ (GitHub Pages, custom domain
  from the `CNAME` file) with the dashboard at https://familyhaven.online/admin/.
