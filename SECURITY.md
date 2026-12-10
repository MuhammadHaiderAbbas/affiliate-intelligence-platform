# Security model

## Secrets

- Browsers only ever receive the Supabase **anon** key and public URLs. The
  service role key, database URL, Stripe secret key, webhook secret and AI or
  search keys exist only as Supabase Edge Function secrets (and, for one-off
  scripts, on your own machine). An end-to-end test fails the build if a
  secret-looking string appears in either website's output.
- No card data is stored: Stripe Checkout and the customer portal collect it.
  The database keeps Stripe IDs, amounts and statuses only.
- Live Stripe keys are refused unless `STRIPE_ALLOW_LIVE=true`; live-mode
  webhook events are ignored under the same rule.

## Access control

- Row level security is enabled on every table in `public`; the `private` and
  `billing` schemas are not exposed through the API at all.
- Roles: `owner`, `admin`, `editor`, `viewer`, stored in `private.user_roles`
  and granted only by owners through audited functions. Public sign-up is
  disabled at first: customers are invited until you switch registration on
  (`enable_signup` in Supabase Auth plus `PUBLIC_REGISTRATION_ENABLED`).
- Editors work on unpublished articles only. A trigger stops any browser
  session from publishing, unpublishing, changing a live article or marking
  its own work as checked. Only the publication controller (Edge Function)
  can publish.
- Subscriptions are unlocked only by verified Stripe webhooks (signature
  checked, each event processed once by `stripe_event_id`), never by the
  checkout success page.
- Paid reports are served by `get_report()`, which checks the purchase or a
  Business subscription in the database.

## AI agents

- Agents never write SQL, never run code and cannot change billing, row level
  security, roles or the emergency controller. They return JSON that code
  validates; anything that fails validation is discarded.
- Web content is untrusted: it is sanitised (control and invisible characters
  stripped, delimiters neutralised), wrapped in `<untrusted_source>` blocks and
  models are told never to follow instructions inside it.
- Publishing depends on deterministic checks, not on model judgement. Mock
  evidence can never be published outside local development.
- Searches use provider APIs with daily budgets; there is no free-form
  scraping. The link checker only requests public https hosts and checks every
  redirect hop, so it cannot be bounced to internal addresses.
- An emergency stop (dashboard → Security) halts every job except takedowns.

## Operations

- Every admin action, role change, settings change and publication decision is
  written to an append-only audit log.
- Public endpoints (checkout, click tracking, discovery) are rate limited.
- GitHub Actions are pinned to commit SHAs and updated by Dependabot.
  Protect `main` (Settings → Branches) and require the CI checks to pass.

## Reporting a problem

Please report security issues privately to the repository owner rather than
opening a public issue.
