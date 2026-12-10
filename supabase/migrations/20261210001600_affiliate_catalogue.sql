-- =============================================================================
-- Affiliate catalogue instead of subscriptions.
--
-- The site is an affiliate storefront: visitors browse products and buy from
-- retailers through tracked links. There are no memberships, plans, paid
-- reports or Stripe payments, so this migration removes them:
--   - the billing schema (Stripe customers, subscriptions, payments...), which
--     only this app used and which held no rows;
--   - the entitlement, paid-report and subscriber functions;
--   - the Stripe figures on the dashboard overview.
--
-- It also makes every manually managed offer trackable: saving a retailer
-- offer with an https link creates (or updates) its /go/ link, so clicks are
-- counted without waiting for an article to be published. Imported products
-- keep the links the importer makes for them.
--
-- Only this app's own objects are touched. Idempotent.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Subscriptions and paid reports
-- -----------------------------------------------------------------------------
drop function if exists public.admin_billing_overview();
drop function if exists public.subscriber_opportunities(integer);
drop function if exists public.my_report_purchases();
drop function if exists public.get_report(uuid);
drop function if exists public.list_paid_reports();
drop function if exists public.has_report_access(uuid);
drop function if exists public.my_entitlement();
drop schema if exists billing cascade;

-- -----------------------------------------------------------------------------
-- 2. Dashboard overview without Stripe figures
-- -----------------------------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_staff();
  select jsonb_build_object(
    'products_by_status', coalesce((select jsonb_object_agg(status, n) from (
      select status, count(*) n from public.products group by status) s), '{}'::jsonb),
    'articles_by_status', coalesce((select jsonb_object_agg(status, n) from (
      select status, count(*) n from public.articles group by status) s), '{}'::jsonb),
    'jobs_by_status', coalesce((select jsonb_object_agg(status, n) from (
      select status, count(*) n from private.job_queue group by status) s), '{}'::jsonb),
    'offers_active', (select count(*) from public.product_offers where status = 'active'),
    'retailers_active', (select count(*) from public.merchants where status = 'active'),
    'clicks_7d', (select count(*) from public.affiliate_clicks where clicked_at > now() - interval '7 days'),
    'unique_visitors_7d', (select count(distinct visitor_hash) from public.affiliate_clicks
                           where clicked_at > now() - interval '7 days'),
    'affiliate_commission_30d', coalesce((select sum(commission) from public.affiliate_transactions
      where occurred_at > now() - interval '30 days' and status <> 'declined'), 0),
    'ai_calls_today', (select count(*) from public.aip_agent_runs
      where provider is not null and provider <> 'mock' and started_at >= date_trunc('day', now())),
    'search_queries_today', (select count(*) from public.search_queries
      where provider <> 'mock' and executed_at >= date_trunc('day', now())),
    'emergency_stop', coalesce((select (value)::boolean from public.system_settings where key = 'emergency.stop'), false)
  ) into v;
  return v;
end;
$$;

revoke execute on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Tracked /go/ links for manually managed offers
-- -----------------------------------------------------------------------------
create or replace function private.sync_offer_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.affiliate_links%rowtype;
  v_base text;
  v_slug text;
  v_imported boolean;
begin
  select (p.source_network is not null) into v_imported from public.products p where p.id = new.product_id;
  if coalesce(v_imported, false) then
    return new; -- the importer manages links for imported products
  end if;

  select * into v_link from public.affiliate_links where offer_id = new.id order by created_at limit 1;

  if new.url !~ '^https://' then
    -- Tracked links must be https; an http offer is shown as a plain link.
    if found then
      update public.affiliate_links set status = 'disabled' where offer_id = new.id and status <> 'disabled';
    end if;
    return new;
  end if;

  if found then
    update public.affiliate_links
    set destination_url = new.url,
        programme_id = new.programme_id,
        status = case
          when new.status <> 'active' then 'disabled'
          when v_link.destination_url is distinct from new.url then 'active'
          when v_link.status = 'disabled' then 'active'
          else v_link.status end,
        last_checked_at = case when v_link.destination_url is distinct from new.url then null else v_link.last_checked_at end,
        last_status_code = case when v_link.destination_url is distinct from new.url then null else v_link.last_status_code end
    where id = v_link.id;
    return new;
  end if;

  if new.status <> 'active' then
    return new;
  end if;

  select left(regexp_replace(p.slug || '-' || m.slug, '[^a-z0-9-]+', '-', 'g'), 58)
  into v_base
  from public.products p, public.merchants m
  where p.id = new.product_id and m.id = new.merchant_id;
  v_base := trim(both '-' from coalesce(v_base, 'offer'));
  if length(v_base) < 3 then v_base := 'offer-' || v_base; end if;
  v_slug := v_base;
  if exists (select 1 from public.affiliate_links where slug = v_slug) then
    v_slug := left(v_base, 52) || '-' || left(replace(new.id::text, '-', ''), 6);
  end if;

  insert into public.affiliate_links (slug, offer_id, programme_id, destination_url)
  values (v_slug, new.id, new.programme_id, new.url)
  on conflict (slug) do nothing;
  return new;
end;
$$;

revoke execute on function private.sync_offer_link() from public;

drop trigger if exists product_offers_sync_link on public.product_offers;
create trigger product_offers_sync_link
after insert or update of url, status, programme_id on public.product_offers
for each row execute function private.sync_offer_link();

-- Links for offers that already exist.
update public.product_offers set url = url
where url ~ '^https://' and status = 'active'
  and not exists (select 1 from public.affiliate_links l where l.offer_id = product_offers.id);
