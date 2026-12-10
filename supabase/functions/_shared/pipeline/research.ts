import { agentRole, requireEnabled, requireTool, startRun, finishRun } from "../agents/registry.ts";
import { sanitizeUntrusted } from "../core/sanitize.ts";
import { enqueue } from "../queue.ts";
import { getSearchProvider } from "../search/providers.ts";
import { fullName, hostname, type JobHandler, loadProduct, payloadString, searchAndRecord } from "./common.ts";

/** research.collect: gather independent evidence about a product (no AI call). */
export const researchCollect: JobHandler = async ({ sql, job }) => {
  const product = await loadProduct(sql, payloadString(job, "product_id"));
  if (["rejected", "archived"].includes(product.status)) return { skipped: product.status };

  const role = await agentRole(sql, "research");
  requireEnabled(role);
  requireTool(role, "search.web");
  const runId = await startRun(sql, role, "research.collect", job.id, { product_id: product.id });

  const search = getSearchProvider();
  const query = `${fullName(product)} review specifications`;
  const { results } = await searchAndRecord(sql, search, query, 6, { purpose: "research", productId: product.id });

  const reportId = await sql.begin(async (tx) => {
    await tx`update public.research_reports set status = 'superseded'
             where product_id = ${product.id} and status in ('draft', 'complete')`;
    const [report] = await tx<{ id: string }[]>`
      insert into public.research_reports (product_id, title)
      values (${product.id}, ${`${fullName(product)}: research report`})
      returning id`;
    const seen = new Set<string>();
    for (const r of results) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      const excerpt = sanitizeUntrusted(r.snippet, 800);
      if (!excerpt) continue;
      const claim = sanitizeUntrusted(excerpt.split(/(?<=[.!?])\s/)[0], 300);
      await tx`
        insert into public.evidence (research_report_id, product_id, claim, excerpt, source_url, source_title,
                                     source_domain, source_provider)
        values (${report!.id}, ${product.id}, ${claim}, ${excerpt}, ${r.url}, ${sanitizeUntrusted(r.title, 200)},
                ${hostname(r.url)}, ${search.name})`;
    }
    if (product.status === "candidate") {
      await tx`update public.products set status = 'researching' where id = ${product.id}`;
    }
    return report!.id;
  });

  const counted = await sql<{ n: number }[]>`select count(*)::int as n from public.evidence where research_report_id = ${reportId}`;
  const n = counted[0]?.n ?? 0;
  await finishRun(sql, runId, { ok: true, output: { research_report_id: reportId, evidence: n } });

  if (n === 0) {
    await sql`update public.products set status = 'rejected', status_reason = 'No evidence found.' where id = ${product.id}`;
    return { research_report_id: reportId, evidence: 0, rejected: true };
  }
  await enqueue(sql, "verification", "verification.verify", { product_id: product.id, research_report_id: reportId },
    `verify:${reportId}`);
  return { research_report_id: reportId, evidence: n };
};
