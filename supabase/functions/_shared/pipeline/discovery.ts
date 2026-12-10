import { agentRole, requireEnabled, requireTool } from "../agents/registry.ts";
import { runAi } from "../agents/run-ai.ts";
import { canonicalKey, dedupeBatch, findDuplicate, slugify } from "../core/dedupe.ts";
import { wrapUntrusted } from "../core/sanitize.ts";
import { parseDiscoveryOutput } from "../core/validate.ts";
import { PermanentError } from "../core/types.ts";
import { enqueue } from "../queue.ts";
import { getSetting } from "../settings.ts";
import { getSearchProvider } from "../search/providers.ts";
import type { Sql } from "../db.ts";
import { type JobHandler, payloadString, searchAndRecord } from "./common.ts";

async function uniqueSlug(sql: Sql, base: string): Promise<string> {
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const [taken] = await sql`select 1 from public.products where slug = ${slug}`;
    if (!taken) return slug;
  }
  throw new Error(`Could not find a free slug for ${base}.`);
}

/** discovery.run: search for a query, extract candidates, de-duplicate, queue research. */
export const discoveryRun: JobHandler = async ({ sql, job }) => {
  const discoveryJobId = payloadString(job, "discovery_job_id");
  const [dj] = await sql<{ id: string; query: string; category_id: string | null; status: string }[]>`
    select id, query, category_id, status from public.discovery_jobs where id = ${discoveryJobId}`;
  if (!dj) throw new PermanentError(`Discovery job ${discoveryJobId} not found.`);
  if (dj.status === "completed" || dj.status === "cancelled") return { skipped: dj.status };

  const role = await agentRole(sql, "discovery");
  requireEnabled(role);
  requireTool(role, "search.web");

  const search = getSearchProvider();
  await sql`update public.discovery_jobs set status = 'running', started_at = now(), provider = ${search.name}
            where id = ${dj.id}`;

  try {
    const { results } = await searchAndRecord(sql, search, dj.query, 8, { purpose: "discovery", discoveryJobId: dj.id });
    const maxNew = await getSetting<number>(sql, "discovery.max_candidates_per_run", 5);

    const prompt = [
      `Research query: ${dj.query}`,
      "Search results:",
      ...results.map((r) => wrapUntrusted(`r${r.rank}`, { title: r.title, url: r.url, snippet: r.snippet })),
    ].join("\n\n");
    const { value: candidates } = await runAi(sql, {
      task: "discovery.extract_candidates",
      prompt,
      context: { query: dj.query, results },
      jobId: job.id,
      parse: (raw) => parseDiscoveryOutput(raw),
    });

    let created = 0;
    let duplicates = 0;
    for (const candidate of dedupeBatch(candidates)) {
      const key = canonicalKey(candidate.brand, candidate.name);
      if (!key) continue;
      const similar = await sql<{ id: string; brand: string | null; name: string }[]>`
        select id, brand, name from public.products
        where canonical_key = ${key} or extensions.similarity(canonical_key, ${key}) > 0.4
        order by extensions.similarity(canonical_key, ${key}) desc limit 10`;
      const duplicate = findDuplicate(candidate, similar);
      const rank = Math.max(1, results.findIndex((r) => candidate.source_urls.includes(r.url)) + 1);
      const strength = Math.max(0.1, 1 - (rank - 1) / 10);

      if (duplicate) {
        duplicates++;
        await sql`insert into public.demand_signals (product_id, category_id, keyword, source, strength)
                  values (${duplicate.id}, ${dj.category_id}, ${dj.query}, ${`search:${search.name}`}, ${strength})`;
        continue;
      }
      if (created >= maxNew) continue;

      const slug = await uniqueSlug(sql, slugify(`${candidate.brand ?? ""} ${candidate.name}`));
      const [product] = await sql<{ id: string }[]>`
        insert into public.products (category_id, brand, name, slug, canonical_key, summary, status)
        values (${dj.category_id}, ${candidate.brand}, ${candidate.name}, ${slug}, ${key}, ${candidate.reason || null}, 'candidate')
        on conflict (canonical_key) do nothing
        returning id`;
      if (!product) {
        duplicates++;
        continue;
      }
      created++;
      await sql`insert into public.demand_signals (product_id, category_id, keyword, source, strength)
                values (${product.id}, ${dj.category_id}, ${dj.query}, ${`search:${search.name}`}, ${strength})`;
      await enqueue(sql, "research", "research.collect", { product_id: product.id }, `research:${product.id}`);
    }

    await sql`update public.discovery_jobs set status = 'completed', completed_at = now(), candidates_found = ${created}
              where id = ${dj.id}`;
    return { results: results.length, candidates: candidates.length, created, duplicates };
  } catch (error) {
    const final = error instanceof PermanentError || job.attempt_count >= job.max_attempts;
    await sql`update public.discovery_jobs set status = ${final ? "failed" : "queued"}, error = ${String(error).slice(0, 500)}
              where id = ${dj.id}`;
    throw error;
  }
};
