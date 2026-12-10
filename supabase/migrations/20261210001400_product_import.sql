-- =============================================================================
-- Automatic product import from affiliate networks.
--
-- A scheduled GitHub Actions job (packages/importer) reads the official APIs
-- and product feeds of the affiliate networks you have joined, and lists the
-- products on the storefront. Each imported product keeps its network id so
-- that later runs refresh it in place (price, stock, media) instead of
-- creating duplicates.
--
-- Imported products are only published with at least three images and one
-- video. The rule is enforced here as well as in the importer, so a bug in
-- the job cannot put a half-complete product on the site.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Product details from the network: specs, feature bullets, source.
-- -----------------------------------------------------------------------------
alter table public.products
  add column specs jsonb not null default '{}'::jsonb check (jsonb_typeof(specs) = 'object'),
  add column features text[] not null default '{}',
  add column source_network text check (source_network in ('ebay', 'amazon', 'awin', 'cj')),
  add column source_product_id text,
  add column source_url text check (source_url is null or source_url ~ '^https://'),
  add column last_imported_at timestamptz,
  add constraint products_source_complete
    check ((source_network is null) = (source_product_id is null));

create unique index products_source_idx on public.products (source_network, source_product_id)
  where source_network is not null;

-- -----------------------------------------------------------------------------
-- 2. Product photos and videos.
-- -----------------------------------------------------------------------------
create table public.product_media (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  -- Image file, or the video's watch page.
  url text not null check (url ~ '^https://'),
  -- Videos only: the player address to put in an iframe.
  embed_url text check (embed_url is null or embed_url ~ '^https://'),
  thumbnail_url text check (thumbnail_url is null or thumbnail_url ~ '^https://'),
  alt text,
  position integer not null default 0 check (position >= 0),
  -- Where the file came from: the network feed, or the brand's YouTube channel.
  provider text not null,
  attribution text,
  created_at timestamptz not null default now(),
  unique (product_id, kind, url)
);

create index product_media_product_idx on public.product_media (product_id, kind, position);

-- -----------------------------------------------------------------------------
-- 3. What to import: one row per search or feed, managed on the dashboard.
-- -----------------------------------------------------------------------------
create table public.import_sources (
  id uuid primary key default gen_random_uuid(),
  network text not null check (network in ('ebay', 'amazon', 'awin', 'cj')),
  label text not null,
  -- Search words for eBay, Amazon and CJ; optional name filter for Awin feeds.
  query text not null default '',
  -- Network-specific settings, e.g. {"feedIds": "1234,5678"} for Awin,
  -- {"marketplace": "EBAY_GB"} for eBay, {"advertiserIds": "123"} for CJ.
  options jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  category_id uuid references public.categories (id) on delete set null,
  max_products integer not null default 20 check (max_products between 1 and 200),
  min_price numeric(12, 2) check (min_price >= 0),
  max_price numeric(12, 2) check (max_price >= 0),
  enabled boolean not null default true,
  last_run_at timestamptz,
  last_run_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger import_sources_set_updated_at
before update on public.import_sources
for each row execute function private.set_updated_at();

create table public.import_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null default 'schedule' check (trigger in ('schedule', 'manual')),
  status text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  fetched integer not null default 0,
  published integer not null default 0,
  updated integer not null default 0,
  skipped integer not null default 0,
  archived integer not null default 0,
  -- Per-source counts, and why products were skipped (no video, few photos...).
  details jsonb not null default '{}'::jsonb,
  errors jsonb not null default '[]'::jsonb
);

create index import_runs_started_idx on public.import_runs (started_at desc);

-- Products that did not qualify, and why. The importer looks at them again
-- after a week, so the free YouTube quota is not spent on the same misses.
create table public.import_skips (
  network text not null,
  source_product_id text not null,
  title text,
  reasons text[] not null default '{}',
  checked_at timestamptz not null default now(),
  primary key (network, source_product_id)
);

create index import_skips_checked_idx on public.import_skips (checked_at desc);

-- -----------------------------------------------------------------------------
-- 4. Publishing rule for imported products.
-- -----------------------------------------------------------------------------
create or replace function private.guard_imported_product_publish()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  images integer;
  videos integer;
  risk text;
begin
  if new.status <> 'published' or new.source_network is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'published' then
    return new;
  end if;
  select count(*) filter (where kind = 'image'), count(*) filter (where kind = 'video')
    into images, videos
    from public.product_media where product_id = new.id;
  if images < 3 or videos < 1 then
    raise exception 'imported product % needs at least 3 images and 1 video to be published (has % and %)',
      new.slug, images, videos using errcode = 'check_violation';
  end if;
  select c.risk_class into risk from public.categories c where c.id = new.category_id;
  if risk = 'restricted' then
    raise exception 'products in restricted categories are never published automatically'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger products_guard_imported_publish
before insert or update of status on public.products
for each row execute function private.guard_imported_product_publish();

-- -----------------------------------------------------------------------------
-- 5. Access. The importer uses the service role; the website reads media of
--    published products; staff read everything; admins manage sources.
-- -----------------------------------------------------------------------------
revoke all on public.product_media, public.import_sources, public.import_runs, public.import_skips
  from anon, authenticated;
alter table public.product_media enable row level security;
alter table public.import_sources enable row level security;
alter table public.import_runs enable row level security;
alter table public.import_skips enable row level security;

grant select on public.product_media to anon, authenticated;
create policy "public read media of published products" on public.product_media
  for select to anon, authenticated using (
    (select public.is_staff())
    or exists (select 1 from public.products p where p.id = product_id and p.status = 'published'));

grant insert, update, delete on public.product_media to authenticated;
create policy "admin manage" on public.product_media for all to authenticated
  using ((select public.aip_is_admin())) with check ((select public.aip_is_admin()));

grant select, insert, update, delete on public.import_sources to authenticated;
create policy "staff read" on public.import_sources for select to authenticated
  using ((select public.is_staff()));
create policy "admin manage" on public.import_sources for all to authenticated
  using ((select public.aip_is_admin())) with check ((select public.aip_is_admin()));

grant select on public.import_runs to authenticated;
create policy "staff read" on public.import_runs for select to authenticated
  using ((select public.is_staff()));

grant select on public.import_skips to authenticated;
create policy "staff read" on public.import_skips for select to authenticated
  using ((select public.is_staff()));

grant all on public.product_media, public.import_sources, public.import_runs, public.import_skips to service_role;
