-- =============================================================================
-- Affiliate tracking and analytics.
-- Affiliate revenue (commissions reported by networks) is recorded here and is
-- kept separate from Stripe revenue (customer payments, billing schema).
-- =============================================================================

create table public.affiliate_links (
  id uuid primary key default gen_random_uuid(),
  -- Short code used in /go/<slug> redirects.
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,64}$'),
  offer_id uuid references public.product_offers (id) on delete cascade,
  programme_id uuid references public.affiliate_programmes (id) on delete set null,
  destination_url text not null check (destination_url ~ '^https://'),
  status text not null default 'active' check (status in ('active', 'broken', 'disabled')),
  last_checked_at timestamptz,
  last_status_code integer,
  created_at timestamptz not null default now()
);

create index affiliate_links_offer_idx on public.affiliate_links (offer_id);

create table public.affiliate_clicks (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.affiliate_links (id) on delete cascade,
  article_id uuid references public.articles (id) on delete set null,
  -- Salted daily hash: counts unique visitors without storing IP addresses.
  visitor_hash text not null,
  referrer_host text,
  country text,
  clicked_at timestamptz not null default now()
);

create index affiliate_clicks_link_idx on public.affiliate_clicks (link_id, clicked_at desc);
create index affiliate_clicks_clicked_idx on public.affiliate_clicks (clicked_at desc);

create table public.affiliate_transactions (
  id uuid primary key default gen_random_uuid(),
  network_id uuid references public.affiliate_networks (id) on delete set null,
  programme_id uuid references public.affiliate_programmes (id) on delete set null,
  link_id uuid references public.affiliate_links (id) on delete set null,
  external_id text not null,
  sale_amount numeric(12, 2),
  commission numeric(12, 2) not null,
  currency text not null default 'GBP',
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'paid')),
  occurred_at timestamptz not null,
  reported_at timestamptz not null default now(),
  unique (network_id, external_id)
);

create table public.analytics_events (
  id bigint generated always as identity primary key,
  event text not null,
  path text,
  properties jsonb not null default '{}'::jsonb,
  session_hash text,
  occurred_at timestamptz not null default now()
);

create index analytics_events_occurred_idx on public.analytics_events (occurred_at desc);

create table public.traffic_reports (
  id uuid primary key default gen_random_uuid(),
  period_start date not null,
  period_end date not null,
  page_views integer not null default 0,
  unique_visitors integer not null default 0,
  affiliate_clicks integer not null default 0,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (period_start, period_end)
);

create table public.revenue_reports (
  id uuid primary key default gen_random_uuid(),
  period_start date not null,
  period_end date not null,
  affiliate_revenue numeric(12, 2) not null default 0,
  stripe_revenue numeric(12, 2) not null default 0,
  currency text not null default 'GBP',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (period_start, period_end)
);
