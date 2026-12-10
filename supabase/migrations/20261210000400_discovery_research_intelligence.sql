-- =============================================================================
-- Discovery, research evidence and commercial intelligence
-- =============================================================================

create table public.discovery_jobs (
  id uuid primary key default gen_random_uuid(),
  query text not null check (char_length(query) between 2 and 300),
  category_id uuid references public.categories (id) on delete set null,
  provider text,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  requested_by text not null default 'system',
  candidates_found integer not null default 0,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create index discovery_jobs_created_idx on public.discovery_jobs (created_at desc);

create table public.search_queries (
  id uuid primary key default gen_random_uuid(),
  discovery_job_id uuid references public.discovery_jobs (id) on delete cascade,
  product_id uuid references public.products (id) on delete cascade,
  purpose text not null default 'discovery' check (purpose in ('discovery', 'research', 'trend', 'monitoring')),
  provider text not null,
  query text not null,
  result_count integer not null default 0,
  executed_at timestamptz not null default now()
);

create index search_queries_executed_idx on public.search_queries (executed_at desc);

create table public.search_results (
  id uuid primary key default gen_random_uuid(),
  search_query_id uuid not null references public.search_queries (id) on delete cascade,
  url text not null,
  title text,
  snippet text,
  domain text,
  rank integer not null,
  product_id uuid references public.products (id) on delete set null,
  retrieved_at timestamptz not null default now()
);

create index search_results_query_idx on public.search_results (search_query_id);

create table public.research_reports (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'complete', 'superseded')),
  title text,
  summary text,
  body_md text,
  -- Share of collected claims that independent evidence supports (0..1).
  confidence numeric(4, 3) check (confidence between 0 and 1),
  -- Validated output of the verification agent (identity, verified and
  -- unsupported claims with evidence ids).
  verification jsonb,
  -- Paid research reports (Stripe one-off purchase). Price is read server-side.
  is_paid boolean not null default false,
  price_gbp numeric(8, 2) check (price_gbp is null or price_gbp >= 0.5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index research_reports_product_idx on public.research_reports (product_id);

create trigger research_reports_set_updated_at
before update on public.research_reports
for each row execute function private.set_updated_at();

create table public.evidence (
  id uuid primary key default gen_random_uuid(),
  research_report_id uuid references public.research_reports (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  claim text not null,
  excerpt text,
  source_url text not null check (source_url ~ '^https?://'),
  source_title text,
  source_domain text,
  -- Which search provider produced it; 'mock' evidence can never be published.
  source_provider text not null,
  reliability text not null default 'medium' check (reliability in ('high', 'medium', 'low')),
  status text not null default 'unverified'
    check (status in ('unverified', 'supported', 'unsupported', 'contradicted')),
  observed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index evidence_product_idx on public.evidence (product_id);
create index evidence_report_idx on public.evidence (research_report_id);

create table public.evidence_conflicts (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  evidence_a uuid not null references public.evidence (id) on delete cascade,
  evidence_b uuid not null references public.evidence (id) on delete cascade,
  description text not null,
  resolution text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.opportunity_scores (
  product_id uuid primary key references public.products (id) on delete cascade,
  score numeric(5, 2) not null check (score between 0 and 100),
  components jsonb not null,
  model_version text not null,
  computed_at timestamptz not null default now()
);

create index opportunity_scores_score_idx on public.opportunity_scores (score desc);

create table public.score_history (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  score numeric(5, 2) not null,
  components jsonb not null,
  model_version text not null,
  computed_at timestamptz not null default now()
);

create index score_history_product_idx on public.score_history (product_id, computed_at desc);

create table public.demand_signals (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.products (id) on delete cascade,
  category_id uuid references public.categories (id) on delete cascade,
  keyword text not null,
  source text not null,
  -- 0..1, relative strength from the source (e.g. search rank, mentions).
  strength numeric(4, 3) not null default 0 check (strength between 0 and 1),
  observed_at timestamptz not null default now()
);

create index demand_signals_product_idx on public.demand_signals (product_id);
create index demand_signals_category_idx on public.demand_signals (category_id);
