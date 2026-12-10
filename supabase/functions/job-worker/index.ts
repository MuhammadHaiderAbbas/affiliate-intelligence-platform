// Job worker: claims due jobs from the Postgres queue and runs the agent
// pipeline. Called every minute by pg_cron (only when work is due) with a
// shared secret from Supabase Vault, or manually by an admin from the dashboard.
import { BudgetExceededError } from "../_shared/agents/registry.ts";
import { retryDelaySeconds } from "../_shared/core/backoff.ts";
import { PermanentError } from "../_shared/core/types.ts";
import { InvalidModelOutputError } from "../_shared/core/json.ts";
import { requireRole } from "../_shared/auth.ts";
import { db, type Sql } from "../_shared/db.ts";
import { envInt } from "../_shared/env.ts";
import { handler, HttpError, json } from "../_shared/http.ts";
import { claim, complete, fail, type Job } from "../_shared/queue.ts";
import { emergencyStop, rememberWorkerUrl } from "../_shared/settings.ts";
import { HANDLERS } from "../_shared/pipeline/index.ts";

function constantTimeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function authorise(req: Request, sql: Sql): Promise<string> {
  const secret = req.headers.get("x-worker-secret");
  if (secret) {
    const [row] = await sql<{ secret: string }[]>`
      select decrypted_secret as secret from vault.decrypted_secrets where name = 'aip_worker_secret'`;
    if (row?.secret && constantTimeEqual(secret, row.secret)) return "cron";
    throw new HttpError(401, "Unauthorised");
  }
  const { user } = await requireRole(req, sql, ["owner", "admin"]);
  return `user:${user.id}`;
}

function secondsUntilUtcMidnight(now = new Date()): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5);
  return Math.ceil((next - now.getTime()) / 1000);
}

interface JobOutcome {
  id: string;
  job_type: string;
  status: string;
  error?: string;
}

async function runJob(sql: Sql, job: Job): Promise<JobOutcome> {
  const run = HANDLERS[job.job_type];
  if (!run) {
    await fail(sql, job.id, `No handler for job type ${job.job_type}.`, 0, true);
    return { id: job.id, job_type: job.job_type, status: "dead", error: "unknown job type" };
  }
  try {
    const result = await run({ sql, job });
    await complete(sql, job.id, result);
    return { id: job.id, job_type: job.job_type, status: "succeeded" };
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    if (error instanceof BudgetExceededError) {
      await sql`select private.defer_job(${job.id}, ${secondsUntilUtcMidnight()}, ${message})`;
      return { id: job.id, job_type: job.job_type, status: "deferred", error: message };
    }
    console.error(`job ${job.id} (${job.job_type}) failed:`, message);
    const permanent = error instanceof PermanentError;
    // Invalid model output gets a short retry: the next sample is often fine.
    const delay = error instanceof InvalidModelOutputError ? 60 : retryDelaySeconds(job.attempt_count);
    const status = await fail(sql, job.id, message, delay, permanent);
    return { id: job.id, job_type: job.job_type, status, error: message.slice(0, 300) };
  }
}

const TIME_BUDGET_MS = envInt("WORKER_TIME_BUDGET_MS", 40_000);

Deno.serve(handler(["POST"], async (req) => {
  const sql = db();
  const actor = await authorise(req, sql);
  await rememberWorkerUrl(sql);

  const workerId = `edge-${crypto.randomUUID().slice(0, 8)}`;
  const started = Date.now();
  const outcomes: JobOutcome[] = [];
  let stopped = false;

  // One job at a time so the run stays inside the Edge Function time limit.
  while (Date.now() - started < TIME_BUDGET_MS) {
    stopped = await emergencyStop(sql);
    const [job] = await claim(sql, workerId, 1, stopped ? ["emergency"] : null);
    if (!job) break;
    outcomes.push(await runJob(sql, job));
  }

  return json(req, {
    worker: workerId,
    actor,
    emergency_stop: stopped,
    processed: outcomes.length,
    elapsed_ms: Date.now() - started,
    outcomes,
  });
}));
