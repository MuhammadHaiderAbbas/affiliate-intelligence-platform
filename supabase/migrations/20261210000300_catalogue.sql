-- =============================================================================
-- Catalogue: categories, products, merchants, affiliate programmes and offers
-- =============================================================================

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.categories (id) on delete set null,
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text,
  -- standard: normal products; sensitive: extra care (e.g. baby products);
  -- regulated: health/finance claims need stricter checks;
  -- restricted: never auto-published.
  risk_class text not null default 'standard'
    check (risk_class in ('standard', 'sensitive', 'regulated', 'restricted')),
  status text not null default 'draft' check (status in ('draft', 'published')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger categories_set_updated_at
before update on public.categories
for each row execute function private.set_updated_at();

create table public.products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.categories (id) on delete set null,
  brand text,
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- Normalised brand+name used for de-duplication (see _shared/core/dedupe.ts).
  canonical_key text not null unique,
  summary text,
  description text,
  image_url text,
  image_licence text,
  status text not null default 'candidate'
    check (status in ('candidate', 'researching', 'verified', 'rejected', 'published', 'archived')),
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'verified', 'disputed')),
  status_reason text,
  discovered_at timestamptz not null default now(),
  last_verified_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index products_category_idx on public.products (category_id);
create index products_status_idx on public.products (status);
create index products_canonical_trgm_idx on public.products
  using gin (canonical_key extensions.gin_trgm_ops);

create trigger products_set_updated_at
before update on public.products
for each row execute function private.set_updated_at();

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  name text not null,
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index product_variants_product_idx on public.product_variants (product_id);

create table public.product_identifiers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  kind text not null check (kind in ('gtin', 'ean', 'upc', 'asin', 'mpn', 'isbn', 'sku')),
  value text not null,
  created_at timestamptz not null default now(),
  unique (kind, value)
);

create index product_identifiers_product_idx on public.product_identifiers (product_id);

-- Semantic search (pgvector). 768 dimensions fits common free embedding models;
-- change the dimension in a new migration if you pick a different model.
create table public.product_embeddings (
  product_id uuid primary key references public.products (id) on delete cascade,
  model text not null,
  embedding extensions.vector(768) not null,
  updated_at timestamptz not null default now()
);

create table public.merchants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  website_url text,
  country text not null default 'GB',
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);

create table public.affiliate_networks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  website_url text,
  status text not null default 'not_applied'
    check (status in ('not_applied', 'pending', 'active', 'inactive')),
  notes text,
  created_at timestamptz not null default now()
);

create table public.affiliate_programmes (
  id uuid primary key default gen_random_uuid(),
  network_id uuid references public.affiliate_networks (id) on delete set null,
  merchant_id uuid references public.merchants (id) on delete set null,
  name text not null,
  commission_type text not null default 'percent' check (commission_type in ('percent', 'flat')),
  -- Percent (e.g. 4.5 = 4.5%) or flat amount in GBP, depending on commission_type.
  commission_value numeric(10, 3) not null default 0 check (commission_value >= 0),
  cookie_days integer check (cookie_days >= 0),
  status text not null default 'applied' check (status in ('applied', 'approved', 'rejected', 'paused')),
  terms_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger affiliate_programmes_set_updated_at
before update on public.affiliate_programmes
for each row execute function private.set_updated_at();

create table public.product_offers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  merchant_id uuid not null references public.merchants (id) on delete cascade,
  programme_id uuid references public.affiliate_programmes (id) on delete set null,
  url text not null check (url ~ '^https?://'),
  price numeric(12, 2) check (price >= 0),
  currency text not null default 'GBP',
  availability text not null default 'unknown'
    check (availability in ('in_stock', 'out_of_stock', 'preorder', 'unknown')),
  status text not null default 'active' check (status in ('active', 'inactive')),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, merchant_id)
);

create index product_offers_product_idx on public.product_offers (product_id);

create trigger product_offers_set_updated_at
before update on public.product_offers
for each row execute function private.set_updated_at();

create table public.price_history (
  id bigint generated always as identity primary key,
  offer_id uuid not null references public.product_offers (id) on delete cascade,
  price numeric(12, 2) not null,
  currency text not null,
  observed_at timestamptz not null default now()
);

create index price_history_offer_idx on public.price_history (offer_id, observed_at desc);

create table public.availability_history (
  id bigint generated always as identity primary key,
  offer_id uuid not null references public.product_offers (id) on delete cascade,
  availability text not null,
  observed_at timestamptz not null default now()
);

create index availability_history_offer_idx on public.availability_history (offer_id, observed_at desc);

-- Record price and availability changes automatically.
create or replace function private.record_offer_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.price is not null and (tg_op = 'INSERT' or new.price is distinct from old.price) then
    insert into public.price_history (offer_id, price, currency) values (new.id, new.price, new.currency);
  end if;
  if tg_op = 'INSERT' or new.availability is distinct from old.availability then
    insert into public.availability_history (offer_id, availability) values (new.id, new.availability);
  end if;
  return new;
end;
$$;

create trigger product_offers_history
after insert or update on public.product_offers
for each row execute function private.record_offer_history();
