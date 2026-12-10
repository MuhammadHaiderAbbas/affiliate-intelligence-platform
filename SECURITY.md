# Security model

## Secrets

- Browsers only ever receive the Supabase **anon** key and public URLs. The
  service role key, database URL and AI or
  search keys exist only as Supabase Edge Function secrets (and, for one-off
  scripts, on your own machine). An end-to-end test fails the build if a
  secret-looking string appears in either website's output.
- There are no payments or visitor accounts: the site takes no card data.

## Access control

- Row level security is enabled on every table in `public`; the `private`
  schema is not exposed through the API at all.
- Roles: `owner`, `admin`, `editor`, `viewer`, stored in `private.user_roles`
  and granted only by owners through audited functions. There is no
  public sign-up and no visitor accounts.
- Editors work on unpublished articles only. A trigger stops any browser
  session from publishing, unpublishing, changing a live article or marking
  its own work as checked. Only the publication controller (Edge Function)
  can publish.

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
