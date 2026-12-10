// Direct Postgres access for Edge Functions (SUPABASE_DB_URL is provided by
// the platform). Used for the private and billing schemas, which are not
// exposed through the Data API, and for multi-statement transactions.
import { postgres } from "./deps.ts";
import { requireEnv } from "./env.ts";

export type Sql = ReturnType<typeof postgres>;

let client: Sql | null = null;

export function db(): Sql {
  if (!client) {
    client = postgres(requireEnv("SUPABASE_DB_URL"), {
      prepare: false, // compatible with transaction-mode poolers
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    });
  }
  return client;
}

export async function audit(sql: Sql, actor: string, action: string, entityType: string | null, entityId: string | null, detail: Record<string, unknown> = {}) {
  await sql`select private.audit(${actor}, ${action}, ${entityType}, ${entityId}, ${sql.json(detail as never)})`;
}

/** Fixed-window rate limit; returns false once the bucket is over its limit. */
export async function rateLimit(sql: Sql, bucket: string, max: number, windowSeconds: number): Promise<boolean> {
  const rows = await sql<{ allowed: boolean }[]>`select private.rate_limit_hit(${bucket}, ${max}, ${windowSeconds}) as allowed`;
  return rows[0]?.allowed === true;
}
