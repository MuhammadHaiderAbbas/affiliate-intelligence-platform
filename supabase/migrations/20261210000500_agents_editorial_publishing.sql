-- =============================================================================
-- AI agents, editorial workflow and publishing
-- =============================================================================

create table public.agents (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key in (
    'supervisor', 'discovery', 'trend', 'research', 'verification',
    'financial', 'editorial', 'quality', 'publishing', 'monitoring'
  )),
  name text not null,
  description text not null,
  enabled boolean not null default true,
  active_version integer not null default 1,
  created_at timestamptz not null default now()
);

create table public.agent_versions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents (id) on delete cascade,
  version integer not null check (version > 0),
  -- Layer 2 of the instruction architecture (layer 1, the global platform rules,
  -- and layer 3, the task instructions, live in code and cannot be edited here).
  role_instructions text not null,
  -- Layer 4: tools the agent may use. Enforced in code, never by the model.
  tool_permissions text[] not null default '{}',
  model text,
  notes text,
  created_by text not null default 'system',
  created_at timestamptz not null default now(),
  unique (agent_id, version)
);

create table public.aip_agent_runs (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents (id) on delete cascade,
  agent_version integer not null,
  job_id uuid,
  task text not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  provider text,
  model text,
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  tokens_in integer,
  tokens_out integer,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index aip_agent_runs_started_idx on public.aip_agent_runs (started_at desc);
create index aip_agent_runs_agent_idx on public.aip_agent_runs (agent_id, started_at desc);

create table public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  agent_run_id uuid not null references public.aip_agent_runs (id) on delete cascade,
  kind text not null,
  status text not null default 'done' check (status in ('done', 'skipped', 'failed')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index agent_tasks_run_idx on public.agent_tasks (agent_run_id);

-- -----------------------------------------------------------------------------
-- Editorial
-- -----------------------------------------------------------------------------
create table public.articles (
  id uuid primary key default gen_random_uuid(),
  site_id uuid references public.sites (id) on delete cascade,
  type text not null check (type in ('review', 'comparison', 'guide', 'alternatives', 'deal')),
  title text not null,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  excerpt text,
  body_md text not null default '',
  seo_title text,
  seo_description text,
  status text not null default 'draft'
    check (status in ('draft', 'in_review', 'approved', 'rejected', 'published', 'archived')),
  current_version integer not null default 1,
  quality_status text not null default 'pending' check (quality_status in ('pending', 'passed', 'failed')),
  quality_checked_version integer,
  revision_count integer not null default 0,
  author_label text not null default 'Editorial team',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (type, slug)
);

create index articles_status_idx on public.articles (status);

create trigger articles_set_updated_at
before update on public.articles
for each row execute function private.set_updated_at();

create table public.article_versions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles (id) on delete cascade,
  version integer not null,
  title text not null,
  body_md text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (article_id, version)
);

create table public.article_products (
  article_id uuid not null references public.articles (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  position integer not null default 1,
  verdict text,
  primary key (article_id, product_id)
);

create index article_products_product_idx on public.article_products (product_id);

create table public.article_sources (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles (id) on delete cascade,
  evidence_id uuid references public.evidence (id) on delete set null,
  position integer not null default 1 check (position > 0),
  url text not null check (url ~ '^https?://'),
  title text,
  accessed_at timestamptz not null default now()
);

create index article_sources_article_idx on public.article_sources (article_id, position);

create table public.article_checks (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles (id) on delete cascade,
  article_version integer not null,
  check_key text not null,
  passed boolean not null,
  severity text not null default 'block' check (severity in ('block', 'warn')),
  message text not null,
  created_at timestamptz not null default now()
);

create index article_checks_article_idx on public.article_checks (article_id, article_version);

-- -----------------------------------------------------------------------------
-- Publishing
-- -----------------------------------------------------------------------------
create table public.publishing_jobs (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'published', 'blocked', 'failed')),
  reason text,
  requested_by text not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.published_pages (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null unique references public.articles (id) on delete cascade,
  path text not null unique,
  published_version integer not null,
  published_at timestamptz not null default now(),
  unpublished_at timestamptz
);

create table public.publication_events (
  id bigint generated always as identity primary key,
  article_id uuid not null references public.articles (id) on delete cascade,
  event text not null check (event in ('published', 'updated', 'unpublished', 'blocked')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index publication_events_article_idx on public.publication_events (article_id, created_at desc);
