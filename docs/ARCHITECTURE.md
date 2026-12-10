# Architecture

```
            Cloudflare Pages (free)                     Supabase Free
 ┌──────────────────────────────────────┐   ┌───────────────────────────────────────────┐
 │ apps/public  static Astro site       │   │ Postgres                                  │
 │   built from published rows (anon    │──▶│   public   content, catalogue (RLS)       │
 │   key + RLS); /go/* → track-click    │   │   private  job queue, roles, audit, Vault │
 │ apps/admin   React dashboard         │──▶│   billing  Stripe mirror (no card data)   │
 │   anon key + staff JWT; RLS and      │   │ pg_cron ─ every minute, only if jobs due ─┐│
 │   admin_* functions decide access    │   │ Edge Functions (Deno)                     ││
 └──────────────────────────────────────┘   │   job-worker ◀────────────────────────────┘│
        ▲  rebuild (repository_dispatch,    │   discovery-start, track-click            │
        │  every 6 h, on push)              │   stripe-checkout / -portal / -webhook    │
 ┌──────┴───────────────┐                   │   stripe-subscription-sync / -refund-req. │
 │ GitHub Actions       │◀──────────────────│                                           │
 └──────────────────────┘   after publish   └───────────────────────────────────────────┘
                                                  │ AI gateway        │ search providers │ Stripe (test)
```

## Database

Migrations in `supabase/migrations` run in order:

| File | Contents |
| --- | --- |
| `0100_foundation` | Extensions, schemas, roles enum, role helpers (`is_staff`, `aip_is_admin`...) |
| `0200_users_and_sites` | Audit log (append-only), profiles, role management, sites and settings |
| `0300_catalogue` | Categories, products, merchants, networks, programmes, offers, price history |
| `0400_discovery_research_intelligence` | Discovery jobs, search results, evidence, research reports, scores, demand signals |
| `0500_agents_editorial_publishing` | Agents and versioned instructions, runs, articles, versions, checks, publishing |
| `0600_tracking_analytics` | Affiliate links, clicks (salted hash, no IPs), transactions, reports |
| `0700_billing` | Customers, subscriptions, payments, invoices, webhook events, report purchases, refunds, entitlements |
| `0800_system_compliance` | Job queue, schedules, rate limits, settings, provider health, policy rules |
| `0900_row_level_security` | Policies for every table, and the article guard trigger |
| `1000_dashboard_api` | `admin_*` functions used by the dashboard, `get_report`, `subscriber_opportunities` |
| `1100_reference_data` | Queues, schedules, settings, policy rules, disclosures, agents (all environments) |
| `1200_scheduling` | pg_cron jobs, the worker secret in Vault, housekeeping |
| `1300_ai_articles` | AI article columns, generation runs (one per UK slot per day), publish/unpublish functions |

`supabase/seed.sql` holds fictional demo data for local development only.
`supabase/tests/database` holds the pgTAP tests (`supabase test db`).

## Job queue

A table-based queue (`private.job_queue`). Workers claim jobs with
`FOR UPDATE SKIP LOCKED`, highest priority first. Each job has an idempotency
key (one active job per key), a retry budget with exponential backoff, and a
dead-letter state that staff can retry from the dashboard. Locks older than
the worker's time budget are released automatically.

| Queue | Priority | Job types |
| --- | --- | --- |
| emergency | critical (100) | `emergency.unpublish` |
| publishing | high (80) | `publishing.publish`, `publishing.rebuild` |
| verification | high (78) | `verification.verify` |
| editorial | high (76) | `editorial.draft`, `quality.check` |
| affiliate | high (74) | `scoring.score` |
| research | high (72) | `research.collect` |
| discovery | high (70) | `supervisor.tick`, `discovery.run`, `trend.scan` |
| monitoring | low (20) | `monitoring.check_links` |

pg_cron checks every minute and calls `job-worker` only when a job is due,
so idle projects use almost no Edge Function invocations. The worker runs
jobs one at a time for up to ~40 seconds per call. When the emergency stop is
on, only the emergency queue runs. When an AI or search budget is used up,
jobs are deferred to the next day without using up a retry.

## Agents

Ten agents, each with versioned role instructions and tool permissions stored
in the database (editable on the Agents page, never by agents themselves).

| Agent | Job | Uses a model? |
| --- | --- | --- |
| supervisor | Schedules discovery per category, re-scores stale products, re-queues stuck work | No |
| discovery | Extracts product candidates from search results; code de-duplicates | Yes |
| trend | Extracts demand keywords from search results | Yes |
| research | Stores search results as evidence (sanitised) | No |
| verification | Says which claims the evidence supports; code computes confidence | Yes |
| financial | Deterministic opportunity score (`core/scoring.ts`) | No |
| editorial | Drafts a review from verified claims only; adds the disclosure | Yes |
| quality | Deterministic gate (`core/quality-gate.ts`), then an optional model review | Gate: no; review: yes |
| publishing | Re-checks everything, publishes, requests a site rebuild | No |
| monitoring | Checks affiliate links (public https only, every redirect hop checked) | No |

Every model call is built from four layers, in this order:

1. **Platform rules** (`GLOBAL_RULES`, code): no invented facts, untrusted
   content is data, no medical or financial claims, JSON only.
2. **Role instructions** (database, versioned per agent).
3. **Task instructions** (code, per task): exact output format.
4. **Tool permissions** (database): what the platform will do for the agent.

Retrieved web content goes into the prompt only inside `<untrusted_source>`
blocks after sanitising. Model output is parsed and validated
(`core/validate.ts`); invalid output is retried, then dead-lettered.

## AI and search providers

`_shared/ai/gateway.ts` supports `mock` (default, offline, deterministic),
`gemini`, `groq`, `openrouter`, `ollama`, `openai-compatible` and
`anthropic`. `_shared/search` supports `mock`, `tavily`, `brave` and
`searxng`. Provider health is recorded and shown on the Overview page.
Evidence from the mock search provider is tagged `mock` and can never pass
the quality gate outside local development.

## Publishing

1. The quality gate writes one row per rule to `article_checks`.
2. Approved articles wait for a staff request (or auto-publishing, if turned
   on for non-restricted categories).
3. `publishing.publish` checks: emergency stop, approval of the current
   version, the gate again, and the status of linked products. It then
   publishes the article, its products and category, creates `/go/` links for
   approved https offers, and records a publication event.
4. `publishing.rebuild` (debounced) sends `repository_dispatch:
   content-changed` to GitHub; the deploy workflow rebuilds the static site
   with `PUBLIC_REQUIRE_LIVE_DATA=true`, so it can never deploy demo content.

## Billing

- `stripe-checkout` accepts a plan key or a report ID, never a price. Plan
  keys map to Price IDs from function secrets; report prices come from the
  database.
- `stripe-webhook` verifies the signature, stores each event once
  (`stripe_event_id` is unique), re-fetches subscriptions from Stripe and
  updates `billing.*`. Entitlements come only from this data.
- `stripe-portal` opens the Stripe customer portal; `stripe-refund-request`
  (admins) records and creates refunds; `stripe-subscription-sync` repairs
  drift.

## Websites

- **Public site** (Astro, static): content is loaded at build time through
  PostgREST with the anon key, so row level security limits it to published
  rows. The account, billing and pricing pages call Supabase and Edge
  Functions from the browser. `_headers` (strict CSP) and `_redirects`
  (`/go/<slug>/` → `track-click`) are generated for Cloudflare Pages.
- **Dashboard** (React + Vite): a single-page app; pages load on demand. It
  uses only the anon key and the staff member's session.

## Differences from the specification, and why

| Specification | This build | Reason |
| --- | --- | --- |
| Supabase Queues (pgmq) | Table queue with `SKIP LOCKED` | Same guarantees (priorities, retries, dead letters, idempotency) plus priority ordering, with no extension to enable; fully covered by pgTAP tests. |
| `supabase/config.toml` | `supabase/config.jsonc` | Format used by the current Supabase CLI. |
| Cloudflare Pages Git integration | Direct upload from GitHub Actions | Lets content changes trigger rebuilds and lets CI fail the build when live data is missing. |
| Server-rendered public pages | Static pages rebuilt on change | Free, fast and cacheable. Publication triggers a rebuild within minutes. |
| Research processing as an Edge Function | `research.collect` job run by `job-worker` | One worker with one time budget; avoids Edge Function timeouts. |
| Latest Anthropic SDK | `@anthropic-ai/sdk` pinned to 1.18.0 in Edge Functions | Deno's minimum dependency age policy blocked the newest release at build time; update when it is allowed. |
