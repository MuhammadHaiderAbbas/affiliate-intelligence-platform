-- =============================================================================
-- Row Level Security and grants for every table in the public schema.
--
-- Enabling RLS alone does not remove privileges, so grants are reset first and
-- then given back table by table. supabase/tests/database/01_rls.test.sql fails
-- if any public table is left without RLS.
-- =============================================================================

-- Only this project's own tables are touched: the database may be shared with
-- other apps, whose tables and grants must stay as they are.
do $$
declare
  t text;
  s text;
begin
  foreach t in array array[
    'categories', 'products', 'product_variants', 'product_identifiers',
    'product_embeddings', 'merchants', 'affiliate_networks',
    'affiliate_programmes', 'product_offers', 'price_history',
    'availability_history', 'profiles', 'user_preferences', 'sites',
    'site_domains', 'site_settings', 'affiliate_links', 'affiliate_clicks',
    'affiliate_transactions', 'analytics_events', 'traffic_reports',
    'revenue_reports', 'system_settings', 'provider_health', 'policy_rules',
    'policy_decisions', 'disclosures', 'discovery_jobs', 'search_queries',
    'search_results', 'research_reports', 'evidence', 'evidence_conflicts',
    'opportunity_scores', 'score_history', 'demand_signals', 'agents',
    'agent_versions', 'aip_agent_runs', 'agent_tasks', 'articles',
    'article_versions', 'article_products', 'article_sources',
    'article_checks', 'publishing_jobs', 'published_pages',
    'publication_events'
  ] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('alter table public.%I enable row level security', t);
    for s in
      select pg_get_serial_sequence(format('public.%I', t), a.attname)
      from pg_attribute a
      where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped
    loop
      if s is not null then
        execute format('revoke all on sequence %s from anon, authenticated', s);
      end if;
    end loop;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. Content the public website reads (published rows only; staff see all).
-- -----------------------------------------------------------------------------
grant select on
  public.sites, public.site_settings, public.categories, public.products,
  public.product_variants, public.product_identifiers, public.merchants,
  public.product_offers, public.price_history, public.articles,
  public.article_products, public.article_sources, public.affiliate_links,
  public.disclosures
to anon, authenticated;

create policy "public read active sites" on public.sites
  for select to anon, authenticated using (status = 'active' or (select public.is_staff()));
create policy "public read site settings" on public.site_settings
  for select to anon, authenticated using (true);
create policy "public read published categories" on public.categories
  for select to anon, authenticated using (status = 'published' or (select public.is_staff()));
create policy "public read published products" on public.products
  for select to anon, authenticated using (status = 'published' or (select public.is_staff()));
create policy "public read variants of published products" on public.product_variants
  for select to anon, authenticated using (
    (select public.is_staff())
    or exists (select 1 from public.products p where p.id = product_id and p.status = 'published'));
create policy "public read identifiers of published products" on public.product_identifiers
  for select to anon, authenticated using (
    (select public.is_staff())
    or exists (select 1 from public.products p where p.id = product_id and p.status = 'published'));
create policy "public read active merchants" on public.merchants
  for select to anon, authenticated using (status = 'active' or (select public.is_staff()));
create policy "public read offers of published products" on public.product_offers
  for select to anon, authenticated using (
    (select public.is_staff())
    or (status = 'active'
        and exists (select 1 from public.products p where p.id = product_id and p.status = 'published')));
create policy "public read price history of published offers" on public.price_history
  for select to anon, authenticated using (
    (select public.is_staff())
    or exists (
      select 1 from public.product_offers o join public.products p on p.id = o.product_id
      where o.id = offer_id and o.status = 'active' and p.status = 'published'));
create policy "public read published articles" on public.articles
  for select to anon, authenticated using (status = 'published' or (select public.is_staff()));
create policy "public read products of published articles" on public.article_products
  for select to anon, authenticated using (
    (select public.is_staff())
    or exists (select 1 from public.articles a where a.id = article_id and a.status = 'published'));
create policy "public read sources of published articles" on public.article_sources
  for select to anon, authenticated using (
    (select public.is_staff())
    or exists (select 1 from public.articles a where a.id = article_id and a.status = 'published'));
create policy "public read links of published products" on public.affiliate_links
  for select to anon, authenticated using (
    (select public.is_staff())
    or (status = 'active' and exists (
      select 1 from public.product_offers o join public.products p on p.id = o.product_id
      where o.id = offer_id and o.status = 'active' and p.status = 'published')));
create policy "public read active disclosures" on public.disclosures
  for select to anon, authenticated using (active or (select public.is_staff()));

-- -----------------------------------------------------------------------------
-- 2. Staff-only tables (dashboard reads; background workers write over SQL).
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'site_domains', 'product_embeddings', 'availability_history',
    'affiliate_networks', 'affiliate_programmes',
    'discovery_jobs', 'search_queries', 'search_results',
    'research_reports', 'evidence', 'evidence_conflicts',
    'opportunity_scores', 'score_history', 'demand_signals',
    'agents', 'agent_versions', 'aip_agent_runs', 'agent_tasks',
    'article_versions', 'article_checks',
    'publishing_jobs', 'published_pages', 'publication_events',
    'affiliate_clicks', 'affiliate_transactions',
    'analytics_events', 'traffic_reports', 'revenue_reports',
    'system_settings', 'provider_health', 'policy_rules', 'policy_decisions'
  ] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format(
      'create policy "staff read" on public.%I for select to authenticated using ((select public.is_staff()))', t);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Admin-managed configuration and catalogue (owners and admins write).
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'sites', 'site_domains', 'site_settings', 'categories', 'products',
    'product_variants', 'product_identifiers', 'merchants', 'affiliate_networks',
    'affiliate_programmes', 'product_offers', 'affiliate_links',
    'affiliate_transactions', 'research_reports', 'evidence_conflicts',
    'agents', 'agent_versions', 'system_settings', 'policy_rules', 'disclosures'
  ] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format(
      'create policy "admin manage" on public.%I for all to authenticated '
      'using ((select public.aip_is_admin())) with check ((select public.aip_is_admin()))', t);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Editorial content (owners, admins and editors write). Publishing itself
--    always goes through the deterministic publication controller: editors
--    cannot set status = 'published' directly.
-- -----------------------------------------------------------------------------
grant insert, update, delete on public.articles, public.article_versions,
  public.article_products, public.article_sources to authenticated;

-- Editors work on unpublished articles only (live ones change, and are taken
-- down, through the publication controller).
create policy "editors manage articles" on public.articles
  for all to authenticated
  using ((select public.can_edit_content()) and status <> 'published')
  with check ((select public.can_edit_content()) and status <> 'published');
create policy "editors manage article versions" on public.article_versions
  for all to authenticated
  using ((select public.can_edit_content())) with check ((select public.can_edit_content()));
create policy "editors manage article products" on public.article_products
  for all to authenticated
  using ((select public.can_edit_content())) with check ((select public.can_edit_content()));
create policy "editors manage article sources" on public.article_sources
  for all to authenticated
  using ((select public.can_edit_content())) with check ((select public.can_edit_content()));

-- -----------------------------------------------------------------------------
-- 5. Per-user data
-- -----------------------------------------------------------------------------
grant select, update on public.profiles to authenticated;
create policy "users read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or (select public.is_staff()));
create policy "users update own profile" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant select, insert, update, delete on public.user_preferences to authenticated;
create policy "users manage own preferences" on public.user_preferences
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 6. Guard: browser sessions cannot publish, unpublish, alter live articles or
--    mark their own work as quality-checked. Only the publication controller
--    (Edge Function over SQL) can.
-- -----------------------------------------------------------------------------
create or replace function private.guard_articles()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status = 'published' or new.quality_status <> 'pending' or new.published_at is not null then
      raise exception 'new articles start unpublished and unchecked' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.status = 'published' or new.status = 'published' then
    if new.status is distinct from old.status then
      raise exception 'publishing and unpublishing go through the publication controller' using errcode = '42501';
    end if;
    if (new.title, new.body_md, new.slug, new.type, new.excerpt)
       is distinct from (old.title, old.body_md, old.slug, old.type, old.excerpt) then
      raise exception 'live articles change through a new version and the publication controller' using errcode = '42501';
    end if;
  end if;

  if (new.quality_status, new.quality_checked_version, new.published_at)
     is distinct from (old.quality_status, old.quality_checked_version, old.published_at) then
    raise exception 'quality and publication fields are set by the controllers' using errcode = '42501';
  end if;

  -- Any content change invalidates an earlier approval.
  if (new.title, new.body_md) is distinct from (old.title, old.body_md) then
    new.quality_status := 'pending';
    if new.status = 'approved' then
      new.status := 'in_review';
    end if;
  end if;
  return new;
end;
$$;

create trigger articles_guard
before insert or update on public.articles
for each row execute function private.guard_articles();
