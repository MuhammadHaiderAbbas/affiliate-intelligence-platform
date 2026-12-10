import { agentRole, finishRun, logTask, requireEnabled, startRun } from "../agents/registry.ts";
import { enqueue } from "../queue.ts";
import { getSetting } from "../settings.ts";
import { getSearchProvider } from "../search/providers.ts";
import type { JobHandler } from "./common.ts";

/**
 * supervisor.tick: plans the next cycle. It only queues work for the other
 * agents; every queued job still passes its own checks and budgets.
 */
export const supervisorTick: JobHandler = async ({ sql, job }) => {
  const role = await agentRole(sql, "supervisor");
  requireEnabled(role);
  const runId = await startRun(sql, role, "supervisor.tick", job.id, {});
  const summary: Record<string, unknown> = {};

  // 1. Discovery and trend scans for published, non-restricted categories.
  const search = getSearchProvider();
  if (search.isMock) {
    summary.discovery = "skipped: mock search provider (start discovery from the dashboard)";
  } else {
    const intervalDays = await getSetting<number>(sql, "supervisor.discovery_interval_days", 7);
    const due = await sql<{ id: string; name: string }[]>`
      select c.id, c.name from public.categories c
      where c.status = 'published' and c.risk_class <> 'restricted'
        and not exists (select 1 from public.discovery_jobs d where d.category_id = c.id
                        and d.created_at > now() - make_interval(days => ${intervalDays}))
      order by c.sort_order, c.name limit 2`;
    for (const c of due) {
      const [dj] = await sql<{ id: string }[]>`
        insert into public.discovery_jobs (query, category_id, requested_by)
        values (${`best ${c.name.toLowerCase()} uk`}, ${c.id}, 'agent:supervisor') returning id`;
      await enqueue(sql, "discovery", "discovery.run", { discovery_job_id: dj!.id }, `discovery:${dj!.id}`);
      await enqueue(sql, "discovery", "trend.scan", { category_id: c.id }, `trend:${c.id}`);
      await logTask(sql, runId, "discovery.queued", { category: c.name });
    }
    summary.discovery = due.map((c) => c.name);
  }

  // 2. Re-score products whose score is stale (prices, commissions and demand change).
  const rescoreDays = await getSetting<number>(sql, "supervisor.rescore_after_days", 14);
  const stale = await sql<{ product_id: string }[]>`
    select s.product_id from public.opportunity_scores s join public.products p on p.id = s.product_id
    where p.status in ('verified', 'published') and s.computed_at < now() - make_interval(days => ${rescoreDays})
    order by s.computed_at limit 20`;
  for (const s of stale) {
    await enqueue(sql, "affiliate", "scoring.score", { product_id: s.product_id }, `rescore:${s.product_id}`);
  }
  summary.rescored = stale.length;

  // 3. Candidates that never got researched (for example after a provider outage).
  const stuck = await sql<{ id: string }[]>`
    select p.id from public.products p
    where p.status = 'candidate' and p.created_at < now() - interval '1 day'
      and not exists (select 1 from public.research_reports r where r.product_id = p.id)
    limit 10`;
  for (const p of stuck) await enqueue(sql, "research", "research.collect", { product_id: p.id }, `research:${p.id}`);
  summary.requeued_research = stuck.length;

  await finishRun(sql, runId, { ok: true, output: summary });
  return summary;
};
