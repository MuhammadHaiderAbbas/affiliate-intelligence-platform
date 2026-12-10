-- =============================================================================
-- System: job queue, scheduling, settings, provider health, rate limits.
-- Compliance: policy rules, policy decisions, disclosures.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Durable job queue (Postgres table + SKIP LOCKED). Work survives restarts:
-- a job is only removed from the queue when a worker marks it finished, and
-- jobs held by a worker that died are recovered once their lock expires.
-- Jobs that keep failing end up with status 'dead' (the dead-letter queue).
-- -----------------------------------------------------------------------------
create table private.queues (
  name text primary key,
  priority integer not null,
  paused boolean not null default false,
  description text
);

create table private.job_queue (
  id uuid primary key default gen_random_uuid(),
  queue text not null references private.queues (name),
  job_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'dead', 'cancelled')),
  priority integer not null,
  attempt_count integer not null default 0,
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  completed_at timestamptz,
  dead_lettered_at timestamptz,
  error text,
  result jsonb,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most one queued/running job per idempotency key.
create unique index job_queue_active_idempotency_idx on private.job_queue (idempotency_key)
  where status in ('queued', 'running');
create index job_queue_due_idx on private.job_queue (priority desc, available_at)
  where status = 'queued';
create index job_queue_status_idx on private.job_queue (status, updated_at desc);

create trigger job_queue_set_updated_at
before update on private.job_queue
for each row execute function private.set_updated_at();

create or replace function private.enqueue_job(
  p_queue text,
  p_job_type text,
  p_payload jsonb default '{}'::jsonb,
  p_idempotency_key text default null,
  p_delay_seconds integer default 0,
  p_max_attempts integer default 5
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_priority integer;
begin
  select q.priority into v_priority from private.queues q where q.name = p_queue;
  if v_priority is null then
    raise exception 'unknown queue: %', p_queue;
  end if;

  insert into private.job_queue (queue, job_type, payload, priority, idempotency_key, available_at, max_attempts)
  values (p_queue, p_job_type, coalesce(p_payload, '{}'::jsonb), v_priority, p_idempotency_key,
          now() + make_interval(secs => greatest(p_delay_seconds, 0)), p_max_attempts)
  on conflict (idempotency_key) where status in ('queued', 'running') do nothing
  returning id into v_id;

  if v_id is null then
    select j.id into v_id
    from private.job_queue j
    where j.idempotency_key = p_idempotency_key and j.status in ('queued', 'running');
  end if;
  return v_id;
end;
$$;

create or replace function private.claim_jobs(
  p_worker text,
  p_limit integer default 5,
  p_lock_timeout_seconds integer default 300,
  p_queues text[] default null
)
returns setof private.job_queue
language plpgsql
set search_path = ''
as $$
begin
  -- Recover jobs whose worker stopped mid-run (lock expired).
  update private.job_queue j
     set status = case when j.attempt_count >= j.max_attempts then 'dead' else 'queued' end,
         dead_lettered_at = case when j.attempt_count >= j.max_attempts then now() else null end,
         error = coalesce(j.error || E'\n', '') || 'lock expired (worker stopped before finishing)',
         locked_at = null,
         locked_by = null
   where j.status = 'running'
     and j.locked_at < now() - make_interval(secs => p_lock_timeout_seconds);

  return query
  with due as (
    select j.id
    from private.job_queue j
    join private.queues q on q.name = j.queue
    where j.status = 'queued'
      and j.available_at <= now()
      and not q.paused
      and (p_queues is null or j.queue = any (p_queues))
    order by j.priority desc, j.available_at
    limit greatest(p_limit, 0)
    for update of j skip locked
  )
  update private.job_queue j
     set status = 'running',
         locked_at = now(),
         locked_by = p_worker,
         attempt_count = j.attempt_count + 1
    from due
   where j.id = due.id
  returning j.*;
end;
$$;

create or replace function private.complete_job(p_id uuid, p_result jsonb default null)
returns void
language sql
set search_path = ''
as $$
  update private.job_queue
     set status = 'succeeded', completed_at = now(), locked_at = null, locked_by = null,
         result = p_result, error = null
   where id = p_id and status = 'running';
$$;

-- Retry with a delay, or dead-letter when attempts are used up (or permanent).
create or replace function private.fail_job(
  p_id uuid,
  p_error text,
  p_retry_delay_seconds integer default 60,
  p_permanent boolean default false
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
begin
  update private.job_queue j
     set status = case when p_permanent or j.attempt_count >= j.max_attempts then 'dead' else 'queued' end,
         dead_lettered_at = case when p_permanent or j.attempt_count >= j.max_attempts then now() else null end,
         available_at = now() + make_interval(secs => greatest(p_retry_delay_seconds, 0)),
         error = left(p_error, 4000),
         locked_at = null,
         locked_by = null
   where j.id = p_id and j.status = 'running'
  returning j.status into v_status;
  return v_status;
end;
$$;

-- Put a running job back without using up an attempt (for example when a
-- daily AI or search budget is spent and the job should wait until tomorrow).
create or replace function private.defer_job(p_id uuid, p_delay_seconds integer, p_reason text)
returns void
language sql
set search_path = ''
as $$
  update private.job_queue
     set status = 'queued',
         attempt_count = greatest(attempt_count - 1, 0),
         available_at = now() + make_interval(secs => greatest(p_delay_seconds, 0)),
         error = left(p_reason, 4000),
         locked_at = null,
         locked_by = null
   where id = p_id and status = 'running';
$$;

create or replace function private.due_job_count()
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from private.job_queue j
  join private.queues q on q.name = j.queue
  where not q.paused
    and ((j.status = 'queued' and j.available_at <= now())
         or (j.status = 'running' and j.locked_at < now() - interval '5 minutes'));
$$;

-- -----------------------------------------------------------------------------
-- Recurring work (enqueued by pg_cron, see the cron migration)
-- -----------------------------------------------------------------------------
create table private.scheduled_jobs (
  name text primary key,
  queue text not null references private.queues (name),
  job_type text not null,
  payload jsonb not null default '{}'::jsonb,
  interval_minutes integer not null check (interval_minutes >= 5),
  enabled boolean not null default true,
  next_run_at timestamptz not null default now(),
  last_enqueued_at timestamptz
);

create or replace function private.enqueue_due_scheduled_jobs()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select * from private.scheduled_jobs
    where enabled and next_run_at <= now()
    for update skip locked
  loop
    perform private.enqueue_job(r.queue, r.job_type, r.payload, 'schedule:' || r.name);
    update private.scheduled_jobs
       set last_enqueued_at = now(),
           next_run_at = now() + make_interval(mins => r.interval_minutes)
     where name = r.name;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Where pg_cron should send worker requests. Filled in automatically by the
-- Edge Functions the first time they run on the hosted project.
create table private.worker_config (
  id boolean primary key default true check (id),
  project_url text,
  updated_at timestamptz not null default now()
);

insert into private.worker_config (id) values (true);

-- -----------------------------------------------------------------------------
-- Rate limiting for public endpoints (fixed window counters)
-- -----------------------------------------------------------------------------
create table private.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);

create or replace function private.rate_limit_hit(p_bucket text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into private.rate_limits (bucket, window_start, hits)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start) do update set hits = private.rate_limits.hits + 1
  returning hits into v_hits;
  return v_hits <= p_max;
end;
$$;

-- -----------------------------------------------------------------------------
-- Settings and provider health (readable by staff in the dashboard)
-- Never store secrets here: API keys belong in Supabase function secrets.
-- -----------------------------------------------------------------------------
create table public.system_settings (
  key text primary key check (key ~ '^[a-z0-9_.]+$'),
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now(),
  updated_by text
);

create trigger system_settings_set_updated_at
before update on public.system_settings
for each row execute function private.set_updated_at();

create table public.provider_health (
  provider text primary key,
  kind text not null check (kind in ('ai', 'search', 'affiliate', 'payments', 'hosting')),
  status text not null default 'unknown' check (status in ('ok', 'degraded', 'down', 'unconfigured', 'unknown')),
  last_success_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  consecutive_failures integer not null default 0,
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Compliance
-- -----------------------------------------------------------------------------
create table public.policy_rules (
  key text primary key,
  description text not null,
  severity text not null default 'block' check (severity in ('block', 'warn')),
  config jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create trigger policy_rules_set_updated_at
before update on public.policy_rules
for each row execute function private.set_updated_at();

create table public.policy_decisions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles (id) on delete cascade,
  article_version integer not null,
  rule_key text not null,
  decision text not null check (decision in ('pass', 'warn', 'block')),
  detail text,
  decided_at timestamptz not null default now()
);

create index policy_decisions_article_idx on public.policy_decisions (article_id, decided_at desc);

create table public.disclosures (
  key text primary key,
  title text not null,
  body_md text not null,
  version integer not null default 1,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create trigger disclosures_set_updated_at
before update on public.disclosures
for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Audit sensitive configuration changes made from the dashboard.
-- -----------------------------------------------------------------------------
create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text := coalesce((select auth.uid())::text, current_user);
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  perform private.audit(
    v_actor,
    lower(tg_table_name) || '.' || lower(tg_op),
    tg_table_name,
    coalesce(v_row ->> 'key', v_row ->> 'id', v_row ->> 'site_id'),
    jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end, 'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end)
  );
  return coalesce(new, old);
end;
$$;

create trigger system_settings_audit after insert or update or delete on public.system_settings
for each row execute function private.audit_row_change();
create trigger policy_rules_audit after insert or update or delete on public.policy_rules
for each row execute function private.audit_row_change();
create trigger site_settings_audit after insert or update or delete on public.site_settings
for each row execute function private.audit_row_change();
create trigger agent_versions_audit after insert or update or delete on public.agent_versions
for each row execute function private.audit_row_change();
create trigger affiliate_programmes_audit after insert or update or delete on public.affiliate_programmes
for each row execute function private.audit_row_change();
create trigger disclosures_audit after insert or update or delete on public.disclosures
for each row execute function private.audit_row_change();
