import type { Sql } from "../db.ts";
import type { Job } from "../queue.ts";
import type { SearchProvider } from "../search/providers.ts";
import { recordHealth } from "../health.ts";
import { checkSearchBudget } from "../agents/registry.ts";
import { PermanentError, type RiskClass, type SearchResult } from "../core/types.ts";

export interface JobContext {
  sql: Sql;
  job: Job;
}

export type JobResult = Record<string, unknown>;
export type JobHandler = (ctx: JobContext) => Promise<JobResult>;

export function payloadString(job: Job, key: string): string {
  const value = job.payload[key];
  if (typeof value !== "string" || !value) throw new PermanentError(`Job payload is missing "${key}".`);
  return value;
}

export interface ProductRow {
  id: string;
  brand: string | null;
  name: string;
  slug: string;
  status: string;
  verification_status: string;
  category_id: string | null;
  category_name: string | null;
  risk_class: RiskClass;
}

export async function loadProduct(sql: Sql, id: string): Promise<ProductRow> {
  const rows = await sql<ProductRow[]>`
    select p.id, p.brand, p.name, p.slug, p.status, p.verification_status, p.category_id,
           c.name as category_name, coalesce(c.risk_class, 'standard') as risk_class
    from public.products p left join public.categories c on c.id = p.category_id
    where p.id = ${id}`;
  if (!rows[0]) throw new PermanentError(`Product ${id} not found.`);
  return rows[0];
}

export const fullName = (p: { brand: string | null; name: string }) => [p.brand, p.name].filter(Boolean).join(" ");

/** Run a search (within the daily budget) and store the query and results. */
export async function searchAndRecord(
  sql: Sql,
  provider: SearchProvider,
  query: string,
  maxResults: number,
  link: { purpose: "discovery" | "research" | "trend" | "monitoring"; discoveryJobId?: string; productId?: string },
): Promise<{ results: SearchResult[]; queryId: string }> {
  if (!provider.isMock) await checkSearchBudget(sql);
  let results: SearchResult[];
  try {
    results = await provider.search(query, maxResults);
    if (!provider.isMock) await recordHealth(sql, `search:${provider.name}`, "search", true);
  } catch (error) {
    if (!provider.isMock) await recordHealth(sql, `search:${provider.name}`, "search", false, String(error));
    throw error;
  }
  const [row] = await sql<{ id: string }[]>`
    insert into public.search_queries (discovery_job_id, product_id, purpose, provider, query, result_count)
    values (${link.discoveryJobId ?? null}, ${link.productId ?? null}, ${link.purpose}, ${provider.name}, ${query}, ${results.length})
    returning id`;
  for (const r of results) {
    await sql`
      insert into public.search_results (search_query_id, url, title, snippet, domain, rank, product_id)
      values (${row!.id}, ${r.url}, ${r.title}, ${r.snippet}, ${hostname(r.url)}, ${r.rank}, ${link.productId ?? null})`;
  }
  return { results, queryId: row!.id };
}

export function hostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export const TYPE_PATHS: Record<string, string> = {
  review: "reviews",
  comparison: "comparisons",
  guide: "guides",
  alternatives: "alternatives",
  deal: "deals",
  insight: "articles",
};
