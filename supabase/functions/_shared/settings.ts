import type { Sql } from "./db.ts";
import type { PolicyRule } from "./core/quality-gate.ts";
import { env } from "./env.ts";

export async function getSetting<T>(sql: Sql, key: string, fallback: T): Promise<T> {
  const rows = await sql<{ value: T }[]>`select value from public.system_settings where key = ${key}`;
  return rows[0]?.value ?? fallback;
}

export async function emergencyStop(sql: Sql): Promise<boolean> {
  return (await getSetting<boolean>(sql, "emergency.stop", false)) === true;
}

export async function policyRules(sql: Sql): Promise<PolicyRule[]> {
  return await sql<PolicyRule[]>`select key, severity, enabled, config from public.policy_rules`;
}

export interface SiteSettings {
  site_id: string;
  brand_name: string;
  autopublish_enabled: boolean;
  min_publish_score: number;
  require_affiliate_offer: boolean;
}

export async function mainSite(sql: Sql): Promise<SiteSettings> {
  const rows = await sql<SiteSettings[]>`
    select ss.site_id, ss.brand_name, ss.autopublish_enabled, ss.min_publish_score::float8 as min_publish_score,
           ss.require_affiliate_offer
    from public.site_settings ss join public.sites s on s.id = ss.site_id
    where s.slug = 'main'`;
  if (!rows[0]) throw new Error("Main site is missing; run the migrations.");
  return rows[0];
}

/** Store the URL pg_cron uses to reach the job worker (self-configuring). */
export async function rememberWorkerUrl(sql: Sql): Promise<void> {
  const url = env("WORKER_BASE_URL") ?? env("SUPABASE_URL");
  if (!url) return;
  await sql`update private.worker_config set project_url = ${url}, updated_at = now()
            where project_url is distinct from ${url}`;
}
