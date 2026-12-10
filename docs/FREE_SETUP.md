# Free setup guide

This puts the platform online using free plans only:

| Service | Used for | Free plan notes (check current limits) |
| --- | --- | --- |
| GitHub | Code, CI, deploys, scheduled rebuilds | Actions minutes are unlimited for public repos and limited for private ones. |
| Supabase Free | Postgres, Auth, Edge Functions, pg_cron, Vault | 500 MB database. Projects pause after a week without activity; the health-check workflow keeps it active. |
| Cloudflare Pages | Both websites on `*.pages.dev` | No custom domain needed. |
| Stripe test mode | Subscriptions and paid reports | No business verification needed for test mode. No real money moves. |
| AI / search | Agents | `mock` providers are free and offline. Real free tiers are optional (step 7). |

You need Node 22 (`.nvmrc`), `corepack enable` (for pnpm), and a terminal.
Docker is only needed to run Supabase locally.

Throughout, `<ref>` is your Supabase project reference (the part before
`.supabase.co`).

## 1. Supabase project

1. Create a free account at supabase.com and a new project (choose the region
   closest to your readers, e.g. London). Save the database password.
2. **Authentication → Sign In / Providers**: turn **off** "Allow new users to
   sign up". Access is private to begin with.
3. **Authentication → URL Configuration**: set the Site URL to your public
   site (`https://<public-project>.pages.dev`) and add the dashboard URL
   (`https://<admin-project>.pages.dev/**`) to the redirect URLs. You can
   come back to this after step 4.
4. Apply the database from your machine:

   ```bash
   npx supabase login
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```

   This creates every table, the row level security policies, the job queue,
   the pg_cron schedules and a worker secret in Vault. Demo data in
   `supabase/seed.sql` is **not** pushed.

## 2. Edge Function secrets and deploy

```bash
cp supabase/functions/.env.example supabase/functions/.env
# edit supabase/functions/.env: set PUBLIC_SITE_URL and ADMIN_SITE_URL to your
# pages.dev URLs; leave AI_PROVIDER=mock and SEARCH_PROVIDER=mock for now.
npx supabase secrets set --env-file supabase/functions/.env
npx supabase functions deploy
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and
`SUPABASE_DB_URL` are provided to functions automatically.

> Never set `ALLOW_MOCK_PUBLISH` on the hosted project. It exists so that the
> local pipeline can be tried end to end with fictional data.

## 3. Your owner account

No terminal? Use the **Create admin account** GitHub Action instead: see
[PRODUCT_IMPORT.md, step 2](PRODUCT_IMPORT.md#step-2-your-admin-login).
Automatic product import from affiliate networks is set up in the same guide.

From **Project Settings → API** copy the project URL and the service role key
(keep it secret), then:

```bash
SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/create-admin.mjs you@example.com
```

The script prints a generated password once (or uses `ADMIN_PASSWORD`).
More staff: invite them in Supabase (**Authentication → Users → Invite**),
then grant a role on the dashboard's Users page.

## 4. Cloudflare Pages (two free sites)

1. Create a free Cloudflare account. Note your **Account ID** (dashboard
   sidebar).
2. Create the two Pages projects once:

   ```bash
   npx wrangler login
   npx wrangler pages project create affiliate-intelligence --production-branch main
   npx wrangler pages project create affiliate-intelligence-admin --production-branch main
   ```

   Project names are global; if one is taken, pick another and set
   `CF_PAGES_PUBLIC_PROJECT` / `CF_PAGES_ADMIN_PROJECT` below.
3. **My Profile → API Tokens → Create Token → Custom token** with the
   permission *Account → Cloudflare Pages → Edit*. Copy it.

## 5. GitHub settings

In the repository: **Settings → Secrets and variables → Actions**.

Secrets:

| Name | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Token from step 4.3 |
| `SUPABASE_ACCESS_TOKEN` | supabase.com → Account → Access Tokens |
| `SUPABASE_DB_PASSWORD` | Database password from step 1.1 |

Variables (these are public values):

| Name | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID from step 4.1 |
| `SUPABASE_PROJECT_ID` | `<ref>` |
| `PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `PUBLIC_SUPABASE_ANON_KEY` | Project Settings → API → anon public key |
| `PUBLIC_SITE_URL` | `https://affiliate-intelligence.pages.dev` |
| `ADMIN_SITE_URL` | `https://affiliate-intelligence-admin.pages.dev` |
| `PUBLIC_BILLING_ENABLED` | `false` until step 6 |
| `PUBLIC_REGISTRATION_ENABLED` | `false` |
| `CF_PAGES_PUBLIC_PROJECT`, `CF_PAGES_ADMIN_PROJECT` | Only if you used other names |
| `PUBLIC_CF_ANALYTICS_TOKEN` | Optional: Cloudflare Web Analytics (free, cookieless) |

Then run **Actions → Deploy websites → Run workflow**. The deploy workflows
skip themselves until these variables exist, so nothing fails before setup.

Also recommended:

- **Settings → Branches**: protect `main` and require the *CI* checks.
- **Settings → Code security**: turn on Dependabot alerts (version updates
  are configured in `.github/dependabot.yml`).

### Automatic rebuilds after publishing

The public site is static: it is rebuilt every 6 hours, and immediately after
each publication if the worker can reach GitHub. Create a **fine-grained
personal access token** limited to this repository with *Contents: Read and
write*, then add to `supabase/functions/.env` and run
`npx supabase secrets set --env-file supabase/functions/.env` again:

```
GITHUB_DISPATCH_TOKEN=github_pat_...
GITHUB_REPOSITORY=<owner>/<repo>
```

## 6. Start the worker and try the pipeline

1. Sign in to the dashboard (`ADMIN_SITE_URL/admin`) with your owner account.
2. **Overview → Run worker now** once. This records the worker URL; from then
   on pg_cron calls it every minute, but only when jobs are due.
3. **Settings → Categories**: add a category. **Discovery**: start a run.

With the mock providers the pipeline runs end to end, and the quality gate
then rejects the drafts because their evidence is mock. That is the
safety net working. Switch on real providers (step 7) to publish.

## 7. Stripe in test mode

1. Create a Stripe account and stay in **test mode**. Copy the test secret key
   (`sk_test_...`).
2. Create the products, prices, customer portal and webhook endpoint:

   ```bash
   STRIPE_SECRET_KEY=sk_test_... SUPABASE_URL=https://<ref>.supabase.co \
     node scripts/stripe-setup.mjs
   ```

3. Paste the printed `STRIPE_*` lines and `BILLING_ENABLED=true` into
   `supabase/functions/.env`, also set `STRIPE_SECRET_KEY`, and run
   `npx supabase secrets set --env-file supabase/functions/.env`.
4. Set the GitHub variable `PUBLIC_BILLING_ENABLED=true` and redeploy the
   websites.
5. Test with card `4242 4242 4242 4242`, any future date and any CVC.

Customers need an account to subscribe. Until public registration is on,
invite them from Supabase. Paid research reports are put on sale from the
dashboard's Research page.

## 8. Real AI and search (optional, free tiers)

Set in `supabase/functions/.env`, then `npx supabase secrets set ...` again:

| Provider | Settings | Where to get a key |
| --- | --- | --- |
| Google Gemini | `AI_PROVIDER=gemini`, `AI_API_KEY=...` | Google AI Studio |
| Groq | `AI_PROVIDER=groq`, `AI_API_KEY=...` | console.groq.com |
| OpenRouter (free models) | `AI_PROVIDER=openrouter`, `AI_API_KEY=...`, `AI_MODEL=<model>:free` | openrouter.ai |
| Any OpenAI-compatible API | `AI_PROVIDER=openai-compatible`, `AI_BASE_URL=...`, `AI_API_KEY=...`, `AI_MODEL=...` | your provider |
| Anthropic (paid) | `AI_PROVIDER=anthropic`, `AI_API_KEY=...`, `AI_MODEL=<Claude model ID>` | console.anthropic.com |
| Tavily search | `SEARCH_PROVIDER=tavily`, `SEARCH_API_KEY=...` | tavily.com |
| Brave search | `SEARCH_PROVIDER=brave`, `SEARCH_API_KEY=...` | brave.com/search/api |
| SearXNG (self-hosted) | `SEARCH_PROVIDER=searxng`, `SEARXNG_URL=https://...` | your own instance |

Daily budgets protect free quotas: `ai.daily_call_limit` and
`search.daily_query_limit` on the dashboard's Settings page. When a budget
runs out, jobs wait until the next day instead of failing.

Ollama only works from the hosted functions if your Ollama server is reachable
over https from the internet; for most people it is a local-only option.

## Running locally

```bash
pnpm install
pnpm db:start            # Supabase in Docker: migrations + demo seed data
cp supabase/functions/.env.example supabase/functions/.env
pnpm functions:serve     # Edge Functions on http://127.0.0.1:54321/functions/v1
cp .env.example .env     # set PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 and the local anon key
pnpm dev:public          # http://127.0.0.1:4321
pnpm dev:admin           # http://127.0.0.1:5173/admin
```

`supabase status` prints the local anon key and URLs. To see the whole
pipeline publish with fictional data locally, add `ALLOW_MOCK_PUBLISH=true` to
`supabase/functions/.env`. Never do this on the hosted project.

## Before real customers

- The privacy, cookies, terms and affiliate-disclosure pages are templates.
  Have them reviewed for your business and jurisdiction (UK GDPR, CAP Code,
  consumer law).
- Replace the placeholder brand name on the dashboard's Settings page.
- Stripe live mode needs `STRIPE_ALLOW_LIVE=true`, live keys, a live webhook
  and an activated Stripe account. Leave this until you are ready.
