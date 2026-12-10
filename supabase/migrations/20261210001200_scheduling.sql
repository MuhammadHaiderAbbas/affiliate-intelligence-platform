-- =============================================================================
-- Scheduling with pg_cron + pg_net (both included in the Supabase Free plan).
--
--  * every minute: if jobs are due, call the job-worker Edge Function. When
--    nothing is due no request is made, which keeps Edge Function invocations
--    (a free-tier quota) low.
--  * every 5 minutes: enqueue due recurring jobs (private.scheduled_jobs).
--  * daily: housekeeping so the 500 MB free database does not fill up.
--
-- The worker URL is stored automatically by the Edge Functions the first time
-- they run; the shared secret is generated here and kept in Supabase Vault.
-- =============================================================================

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'aip_worker_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'aip_worker_secret',
      'Shared secret sent by pg_cron to the job-worker Edge Function');
  end if;
end;
$$;

create or replace function private.invoke_worker()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_request bigint;
begin
  if private.due_job_count() = 0 then
    return null;
  end if;
  select project_url into v_url from private.worker_config;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'aip_worker_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  select net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/job-worker',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret),
    body := jsonb_build_object('source', 'pg_cron'),
    timeout_milliseconds := 150000
  ) into v_request;
  return v_request;
end;
$$;

create or replace function private.housekeeping()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.job_queue
   where status in ('succeeded', 'cancelled') and updated_at < now() - interval '30 days';
  delete from private.rate_limits where window_start < now() - interval '1 day';
  delete from public.agent_tasks where created_at < now() - interval '90 days';
  delete from public.analytics_events where occurred_at < now() - interval '180 days';
  -- Only this project's own cron history: the database may be shared.
  delete from cron.job_run_details
   where end_time < now() - interval '7 days'
     and jobid in (select jobid from cron.job where jobname like 'aip-%');
end;
$$;

select cron.schedule('aip-worker', '* * * * *', $cron$select private.invoke_worker()$cron$);
select cron.schedule('aip-schedules', '*/5 * * * *', $cron$select private.enqueue_due_scheduled_jobs()$cron$);
select cron.schedule('aip-housekeeping', '17 3 * * *', $cron$select private.housekeeping()$cron$);
