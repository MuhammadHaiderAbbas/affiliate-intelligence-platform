import type { Sql } from "./db.ts";

export interface Job {
  id: string;
  queue: string;
  job_type: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  max_attempts: number;
}

export async function enqueue(
  sql: Sql,
  queue: string,
  jobType: string,
  payload: Record<string, unknown>,
  idempotencyKey: string | null = null,
  delaySeconds = 0,
): Promise<string> {
  const rows = await sql<{ id: string }[]>`
    select private.enqueue_job(${queue}, ${jobType}, ${sql.json(payload as never)}, ${idempotencyKey}, ${delaySeconds}) as id`;
  return rows[0]!.id;
}

export async function claim(sql: Sql, worker: string, limit: number, queues: string[] | null): Promise<Job[]> {
  return await sql<Job[]>`
    select id, queue, job_type, payload, attempt_count, max_attempts
    from private.claim_jobs(${worker}, ${limit}, 300, ${queues})`;
}

export async function complete(sql: Sql, id: string, result: unknown): Promise<void> {
  await sql`select private.complete_job(${id}, ${sql.json((result ?? null) as never)})`;
}

export async function fail(sql: Sql, id: string, error: string, retryDelaySeconds: number, permanent: boolean): Promise<string> {
  const rows = await sql<{ status: string }[]>`
    select private.fail_job(${id}, ${error}, ${retryDelaySeconds}, ${permanent}) as status`;
  return rows[0]?.status ?? "unknown";
}
