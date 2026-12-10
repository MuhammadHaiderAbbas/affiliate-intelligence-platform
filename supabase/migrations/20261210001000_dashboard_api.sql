-- =============================================================================
-- Dashboard API: security-definer functions that let staff read operational
-- data from the private and billing schemas (which are not exposed through
-- the Data API) and request actions. Every function checks the caller's role.
-- =============================================================================

create or replace function private.require_staff()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only' using errcode = '42501';
  end if;
end;
$$;

create or replace function private.require_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.aip_is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
end;
$$;

-- Map a job type to its queue. Unknown job types are rejected.
create or replace function private.queue_for_job_type(p_job_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case split_part(p_job_type, '.', 1)
    when 'supervisor' then 'discovery'
    when 'discovery' then 'discovery'
    when 'trend' then 'discovery'
    when 'research' then 'research'
    when 'verification' then 'verification'
    when 'scoring' then 'affiliate'
    when 'affiliate' then 'affiliate'
    when 'editorial' then 'editorial'
    when 'quality' then 'editorial'
    when 'publishing' then 'publishing'
    when 'monitoring' then 'monitoring'
    when 'emergency' then 'emergency'
  end;
$$;

-- -----------------------------------------------------------------------------
-- Overview KPIs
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
    'clicks_7d', (select count(*) from public.affiliate_clicks where clicked_at > now() - interval '7 days'),
    'unique_visitors_7d', (select count(distinct visitor_hash) from public.affiliate_clicks
                           where clicked_at > now() - interval '7 days'),
    'affiliate_commission_30d', coalesce((select sum(commission) from public.affiliate_transactions
      where occurred_at > now() - interval '30 days' and status <> 'declined'), 0),
    'stripe_revenue_30d_pence', coalesce((select sum(amount - refunded_amount) from billing.payments
      where status = 'succeeded' and created_at > now() - interval '30 days'), 0),
    'active_subscriptions', (select count(*) from billing.subscriptions where status in ('active', 'trialing')),
    'ai_calls_today', (select count(*) from public.aip_agent_runs
      where provider is not null and provider <> 'mock' and started_at >= date_trunc('day', now())),
    'search_queries_today', (select count(*) from public.search_queries
      where provider <> 'mock' and executed_at >= date_trunc('day', now())),
    'emergency_stop', coalesce((select (value)::boolean from public.system_settings where key = 'emergency.stop'), false)
  ) into v;
  return v;
end;
$$;

-- -----------------------------------------------------------------------------
-- Job queue
-- -----------------------------------------------------------------------------
create or replace function public.admin_job_queue_summary()
returns table (queue text, priority integer, paused boolean, queued bigint, running bigint, dead bigint, succeeded_24h bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_staff();
  return query
    select q.name, q.priority, q.paused,
      count(*) filter (where j.status = 'queued'),
      count(*) filter (where j.status = 'running'),
      count(*) filter (where j.status = 'dead'),
      count(*) filter (where j.status = 'succeeded' and j.completed_at > now() - interval '24 hours')
    from private.queues q
    left join private.job_queue j on j.queue = q.name
    group by q.name, q.priority, q.paused
    order by q.priority desc, q.name;
end;
$$;

create or replace function public.admin_recent_jobs(p_status text default null, p_limit integer default 50)
returns table (
  id uuid, queue text, job_type text, status text, attempt_count integer, max_attempts integer,
  payload jsonb, error text, created_at timestamptz, available_at timestamptz, completed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_staff();
  return query
    select j.id, j.queue, j.job_type, j.status, j.attempt_count, j.max_attempts,
           j.payload, j.error, j.created_at, j.available_at, j.completed_at
    from private.job_queue j
    where p_status is null or j.status = p_status
    order by j.updated_at desc
    limit least(greatest(p_limit, 1), 200);
end;
$$;

create or replace function public.admin_retry_job(p_job_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update private.job_queue
     set status = 'queued', attempt_count = 0, available_at = now(), dead_lettered_at = null,
         locked_at = null, locked_by = null
   where id = p_job_id and status in ('dead', 'cancelled');
  perform private.audit((select auth.uid())::text, 'job.retry', 'job', p_job_id::text, '{}'::jsonb);
end;
$$;

create or replace function public.admin_cancel_job(p_job_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update private.job_queue set status = 'cancelled', locked_at = null, locked_by = null
   where id = p_job_id and status = 'queued';
  perform private.audit((select auth.uid())::text, 'job.cancel', 'job', p_job_id::text, '{}'::jsonb);
end;
$$;

create or replace function public.admin_set_queue_paused(p_queue text, p_paused boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update private.queues set paused = p_paused where name = p_queue;
  perform private.audit((select auth.uid())::text, case when p_paused then 'queue.pause' else 'queue.resume' end,
    'queue', p_queue, '{}'::jsonb);
end;
$$;

-- Request background work from the dashboard. Only these job types are allowed.
create or replace function public.admin_enqueue(p_job_type text, p_payload jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_job_type in ('editorial.draft', 'quality.check') then
    if not public.can_edit_content() then
      raise exception 'editors only' using errcode = '42501';
    end if;
  else
    perform private.require_admin();
  end if;

  if p_job_type not in (
    'supervisor.tick', 'trend.scan', 'research.collect', 'verification.verify', 'scoring.score',
    'editorial.draft', 'quality.check', 'monitoring.check_links'
  ) then
    raise exception 'job type % cannot be requested from the dashboard', p_job_type;
  end if;

  v_id := private.enqueue_job(private.queue_for_job_type(p_job_type), p_job_type, coalesce(p_payload, '{}'::jsonb),
    'dashboard:' || p_job_type || ':' || md5(coalesce(p_payload, '{}'::jsonb)::text));
  perform private.audit((select auth.uid())::text, 'job.enqueue', 'job', v_id::text,
    jsonb_build_object('job_type', p_job_type, 'payload', p_payload));
  return v_id;
end;
$$;

-- Ask the publication controller to publish an article. The controller re-runs
-- every quality gate; this request cannot override them.
create or replace function public.admin_request_publish(p_article_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job uuid;
  v_actor text := (select auth.uid())::text;
begin
  if not public.can_edit_content() then
    raise exception 'editors only' using errcode = '42501';
  end if;
  insert into public.publishing_jobs (article_id, requested_by) values (p_article_id, 'user:' || v_actor);
  v_job := private.enqueue_job('publishing', 'publishing.publish',
    jsonb_build_object('article_id', p_article_id, 'requested_by', 'user:' || v_actor),
    'publish:' || p_article_id::text);
  perform private.audit(v_actor, 'article.request_publish', 'article', p_article_id::text, '{}'::jsonb);
  return v_job;
end;
$$;

create or replace function public.admin_request_unpublish(p_article_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job uuid;
  v_actor text := (select auth.uid())::text;
begin
  perform private.require_admin();
  v_job := private.enqueue_job('emergency', 'emergency.unpublish',
    jsonb_build_object('article_id', p_article_id, 'reason', p_reason, 'requested_by', 'user:' || v_actor),
    'unpublish:' || p_article_id::text);
  perform private.audit(v_actor, 'article.request_unpublish', 'article', p_article_id::text,
    jsonb_build_object('reason', p_reason));
  return v_job;
end;
$$;

-- -----------------------------------------------------------------------------
-- Scheduling and worker status
-- -----------------------------------------------------------------------------
create or replace function public.admin_scheduled_jobs()
returns table (name text, queue text, job_type text, interval_minutes integer, enabled boolean,
               next_run_at timestamptz, last_enqueued_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_staff();
  return query
    select s.name, s.queue, s.job_type, s.interval_minutes, s.enabled, s.next_run_at, s.last_enqueued_at
    from private.scheduled_jobs s order by s.name;
end;
$$;

create or replace function public.admin_update_scheduled_job(p_name text, p_enabled boolean, p_interval_minutes integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update private.scheduled_jobs
     set enabled = p_enabled, interval_minutes = greatest(p_interval_minutes, 5)
   where name = p_name;
  perform private.audit((select auth.uid())::text, 'schedule.update', 'scheduled_job', p_name,
    jsonb_build_object('enabled', p_enabled, 'interval_minutes', p_interval_minutes));
end;
$$;

create or replace function public.admin_worker_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cron boolean := exists (select 1 from pg_extension where extname = 'pg_cron');
begin
  perform private.require_staff();
  return jsonb_build_object(
    'project_url', (select project_url from private.worker_config),
    'cron_installed', v_cron,
    'due_jobs', private.due_job_count(),
    'last_job_finished_at', (select max(completed_at) from private.job_queue),
    'emergency_stop', coalesce((select (value)::boolean from public.system_settings where key = 'emergency.stop'), false)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Billing overview (no card data exists anywhere in this database)
-- -----------------------------------------------------------------------------
create or replace function public.admin_billing_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_staff();
  return jsonb_build_object(
    'subscriptions', coalesce((select jsonb_agg(row_to_json(s)) from (
      select coalesce(plan_key, 'unknown') plan_key, status, count(*) n
      from billing.subscriptions group by 1, 2 order by 1, 2) s), '[]'::jsonb),
    'recent_payments', coalesce((select jsonb_agg(row_to_json(p)) from (
      select id, kind, amount, refunded_amount, currency, status, created_at
      from billing.payments order by created_at desc limit 25) p), '[]'::jsonb),
    'recent_invoices', coalesce((select jsonb_agg(row_to_json(i)) from (
      select id, status, amount_due, amount_paid, currency, created_at
      from billing.invoices order by created_at desc limit 25) i), '[]'::jsonb),
    'webhook_events', coalesce((select jsonb_agg(row_to_json(w)) from (
      select stripe_event_id, type, status, attempts, error, received_at, livemode
      from billing.webhook_events order by received_at desc limit 25) w), '[]'::jsonb),
    'report_purchases', (select count(*) from billing.report_purchases),
    'refund_requests', coalesce((select jsonb_agg(row_to_json(r)) from (
      select id, payment_intent_id, amount, reason, status, error, created_at
      from billing.refund_requests order by created_at desc limit 25) r), '[]'::jsonb)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Audit log
-- -----------------------------------------------------------------------------
create or replace function public.admin_recent_audit_logs(p_limit integer default 100)
returns table (id bigint, actor text, action text, entity_type text, entity_id text, detail jsonb, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_staff();
  return query
    select a.id, a.actor, a.action, a.entity_type, a.entity_id, a.detail, a.created_at
    from private.audit_logs a
    order by a.id desc
    limit least(greatest(p_limit, 1), 500);
end;
$$;

-- -----------------------------------------------------------------------------
-- Customer-facing reads
-- -----------------------------------------------------------------------------
-- Paid research reports offered for sale (titles and summaries only).
create or replace function public.list_paid_reports()
returns table (id uuid, product_id uuid, product_name text, product_slug text, title text, summary text, price_gbp numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, p.id, p.name, p.slug, r.title, r.summary, r.price_gbp
  from public.research_reports r
  join public.products p on p.id = r.product_id
  where r.is_paid and r.status = 'complete' and r.price_gbp is not null and p.status = 'published'
  order by r.updated_at desc;
$$;

-- Full report body: purchasers and staff only.
create or replace function public.get_report(p_report_id uuid)
returns table (id uuid, title text, summary text, body_md text, confidence numeric, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.is_staff() or public.has_report_access(p_report_id)) then
    raise exception 'purchase required' using errcode = '42501';
  end if;
  return query
    select r.id, r.title, r.summary, r.body_md, r.confidence, r.updated_at
    from public.research_reports r where r.id = p_report_id;
end;
$$;

-- Opportunity rankings: a Professional/Business subscriber feature.
create or replace function public.subscriber_opportunities(p_limit integer default 25)
returns table (product_id uuid, product_name text, product_slug text, category_name text, score numeric, computed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.is_staff() or exists (select 1 from public.my_entitlement() e where e.tier in ('pro', 'business'))) then
    raise exception 'a Professional or Business plan is required' using errcode = '42501';
  end if;
  return query
    select p.id, p.name, p.slug, c.name, s.score, s.computed_at
    from public.opportunity_scores s
    join public.products p on p.id = s.product_id
    left join public.categories c on c.id = p.category_id
    where p.status = 'published'
    order by s.score desc
    -- Professional: top 25. Business and staff: up to 100.
    limit least(greatest(p_limit, 1),
                case when public.is_staff() or exists (select 1 from public.my_entitlement() e where e.tier = 'business')
                     then 100 else 25 end);
end;
$$;

-- -----------------------------------------------------------------------------
-- Function privileges: none of this project's functions in public is
-- executable unless granted here. Only this project's own functions are
-- revoked, because the database may be shared with other apps.
-- -----------------------------------------------------------------------------
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname = any (array[
        'admin_billing_overview', 'admin_cancel_job', 'admin_enqueue', 'admin_find_user',
        'admin_grant_role', 'admin_job_queue_summary', 'admin_list_staff', 'admin_overview',
        'admin_recent_audit_logs', 'admin_recent_jobs', 'admin_request_publish',
        'admin_request_unpublish', 'admin_retry_job', 'admin_revoke_role',
        'admin_scheduled_jobs', 'admin_set_queue_paused', 'admin_update_scheduled_job',
        'admin_worker_status', 'aip_is_admin', 'bootstrap_owner', 'can_edit_content',
        'get_report', 'has_any_role', 'has_report_access', 'is_owner', 'is_staff',
        'list_paid_reports', 'my_entitlement', 'my_report_purchases', 'my_roles',
        'subscriber_opportunities'])
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;

-- Used inside RLS policies, so every API role needs them.
grant execute on function
  public.has_any_role(text[]), public.is_staff(), public.can_edit_content(),
  public.aip_is_admin(), public.is_owner()
to anon, authenticated;

grant execute on function public.list_paid_reports() to anon, authenticated;

grant execute on function
  public.my_roles(), public.my_entitlement(), public.has_report_access(uuid),
  public.my_report_purchases(), public.get_report(uuid), public.subscriber_opportunities(integer),
  public.admin_grant_role(uuid, text), public.admin_revoke_role(uuid, text), public.admin_list_staff(), public.admin_find_user(text),
  public.admin_overview(), public.admin_job_queue_summary(), public.admin_recent_jobs(text, integer),
  public.admin_retry_job(uuid), public.admin_cancel_job(uuid), public.admin_set_queue_paused(text, boolean),
  public.admin_enqueue(text, jsonb), public.admin_request_publish(uuid), public.admin_request_unpublish(uuid, text),
  public.admin_scheduled_jobs(), public.admin_update_scheduled_job(text, boolean, integer),
  public.admin_worker_status(), public.admin_billing_overview(), public.admin_recent_audit_logs(integer)
to authenticated;

grant execute on function public.bootstrap_owner(uuid) to service_role;
