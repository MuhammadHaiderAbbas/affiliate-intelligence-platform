-- The job queue survives interruptions, retries with delays and dead-letters.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

delete from private.job_queue;

select isnt(private.enqueue_job('research', 'research.collect', '{"product_id":"p1"}', 'research:p1'), null,
  'enqueue returns a job id');
select is(
  private.enqueue_job('research', 'research.collect', '{"product_id":"p1"}', 'research:p1'),
  (select id from private.job_queue where idempotency_key = 'research:p1'),
  'enqueueing the same idempotency key again returns the existing job');
select is((select count(*)::int from private.job_queue), 1, 'no duplicate job was created');
select throws_ok($$ select private.enqueue_job('nope', 'x.y') $$, 'P0001', 'unknown queue: nope', 'unknown queues are rejected');

-- Priority: emergency before monitoring before nothing else.
select private.enqueue_job('monitoring', 'monitoring.check_links', '{}', 'monitor');
select private.enqueue_job('emergency', 'emergency.unpublish', '{}', 'emergency');
select is((select job_type from private.claim_jobs('w1', 1)), 'emergency.unpublish', 'emergency jobs are claimed first');

-- Retry then dead-letter.
update private.job_queue set max_attempts = 2 where idempotency_key = 'research:p1';
select is((select attempt_count from private.claim_jobs('w1', 1, 300, array['research'])), 1, 'claim counts the attempt');
select is(private.fail_job((select id from private.job_queue where idempotency_key = 'research:p1'), 'boom', 3600),
  'queued', 'a failed job is re-queued while attempts remain');
select is((select count(*)::int from private.claim_jobs('w1', 5, 300, array['research'])), 0,
  'a re-queued job waits for its retry delay');
update private.job_queue set available_at = now() where idempotency_key = 'research:p1';
select is((select attempt_count from private.claim_jobs('w1', 1, 300, array['research'])), 2, 'second attempt');
select is(private.fail_job((select id from private.job_queue where idempotency_key = 'research:p1'), 'boom again', 1),
  'dead', 'a job that used all attempts is dead-lettered');
select isnt((select dead_lettered_at from private.job_queue where idempotency_key = 'research:p1'), null,
  'dead-letter time is recorded');

-- Permanent failures skip retries.
select private.enqueue_job('editorial', 'editorial.draft', '{}', 'perm');
select private.claim_jobs('w1', 1, 300, array['editorial']);
select is(private.fail_job((select id from private.job_queue where idempotency_key = 'perm'), 'bad input', 60, true),
  'dead', 'permanent failures are dead-lettered immediately');

-- A worker that stops mid-job: the lock expires and the job runs again.
select private.claim_jobs('w-crashed', 1, 300, array['monitoring']);
update private.job_queue set locked_at = now() - interval '10 minutes' where idempotency_key = 'monitor';
select is((select locked_by from private.claim_jobs('w2', 1, 300, array['monitoring'])), 'w2',
  'an expired lock is recovered and the job is claimed by another worker');

select lives_ok($$ select private.complete_job((select id from private.job_queue where idempotency_key = 'monitor'), '{"ok":true}') $$,
  'completing a job works');
select is((select status from private.job_queue where idempotency_key = 'monitor'), 'succeeded', 'job marked succeeded');

-- Deferring (daily budget spent) does not use up an attempt.
select private.enqueue_job('research', 'research.collect', '{}', 'defer-test');
select private.claim_jobs('w1', 1, 300, array['research']);
select lives_ok($$ select private.defer_job((select id from private.job_queue where idempotency_key = 'defer-test'), 600, 'budget') $$,
  'deferring a running job works');
select results_eq(
  $$ select status, attempt_count, available_at > now() + interval '5 minutes' from private.job_queue where idempotency_key = 'defer-test' $$,
  $$ values ('queued'::text, 0, true) $$,
  'a deferred job is queued again, later, with its attempt given back');

-- Paused queues are skipped.
update private.queues set paused = true where name = 'discovery';
select private.enqueue_job('discovery', 'supervisor.tick', '{}', 'paused-test');
select is((select count(*)::int from private.claim_jobs('w1', 5, 300, array['discovery'])), 0, 'paused queues are not claimed');
update private.queues set paused = false where name = 'discovery';

-- Scheduled jobs.
update private.scheduled_jobs set next_run_at = now() - interval '1 minute';
select cmp_ok(private.enqueue_due_scheduled_jobs(), '>=', 1, 'due scheduled jobs are enqueued');
select ok((select bool_and(next_run_at > now()) from private.scheduled_jobs), 'next run times move forward');

-- Worker invocation only happens when there is work and the URL is known.
delete from private.job_queue;
select is(private.invoke_worker(), null, 'no request is made when nothing is due');

select * from finish();
rollback;
