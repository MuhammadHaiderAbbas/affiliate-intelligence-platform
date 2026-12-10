import type { Sql } from "./db.ts";

export async function recordHealth(
  sql: Sql,
  provider: string,
  kind: "ai" | "search" | "affiliate" | "payments" | "hosting",
  ok: boolean,
  error?: string,
): Promise<void> {
  if (ok) {
    await sql`
      insert into public.provider_health (provider, kind, status, last_success_at, consecutive_failures, updated_at)
      values (${provider}, ${kind}, 'ok', now(), 0, now())
      on conflict (provider) do update
        set status = 'ok', last_success_at = now(), consecutive_failures = 0, updated_at = now()`;
  } else {
    await sql`
      insert into public.provider_health (provider, kind, status, last_error_at, last_error, consecutive_failures, updated_at)
      values (${provider}, ${kind}, 'degraded', now(), ${(error ?? "").slice(0, 500)}, 1, now())
      on conflict (provider) do update
        set consecutive_failures = public.provider_health.consecutive_failures + 1,
            status = case when public.provider_health.consecutive_failures + 1 >= 3 then 'down' else 'degraded' end,
            last_error_at = now(), last_error = excluded.last_error, updated_at = now()`;
  }
}
