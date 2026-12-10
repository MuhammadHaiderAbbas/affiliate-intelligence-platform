import { agentRole, finishRun, requireEnabled, requireTool, startRun } from "../agents/registry.ts";
import { competitionFromUrls, distinctDomains } from "../core/domains.ts";
import { SCORING_MODEL_VERSION, scoreOpportunity } from "../core/scoring.ts";
import { enqueue } from "../queue.ts";
import { mainSite } from "../settings.ts";
import { type JobHandler, loadProduct, payloadString } from "./common.ts";

/** scoring.score: deterministic opportunity score (financial agent, no AI). */
export const scoringScore: JobHandler = async ({ sql, job }) => {
  const product = await loadProduct(sql, payloadString(job, "product_id"));
  if (["rejected", "archived"].includes(product.status)) return { skipped: product.status };

  const role = await agentRole(sql, "financial");
  requireEnabled(role);
  requireTool(role, "affiliate.read");
  const runId = await startRun(sql, role, "scoring.score", job.id, { product_id: product.id });

  const [demand] = await sql<{ strength: number | null; n: number }[]>`
    select avg(strength)::float8 as strength, count(*)::int as n from public.demand_signals
    where (product_id = ${product.id} or (product_id is null and category_id = ${product.category_id}))
      and observed_at > now() - interval '90 days'`;

  const [commission] = await sql<{ percent: number | null; flat: number | null; price: number | null; offers: number }[]>`
    select max(ap.commission_value) filter (where ap.commission_type = 'percent')::float8 as percent,
           max(ap.commission_value) filter (where ap.commission_type = 'flat')::float8 as flat,
           min(o.price) filter (where o.currency = 'GBP')::float8 as price,
           count(*) filter (where ap.status = 'approved')::int as offers
    from public.product_offers o
    left join public.affiliate_programmes ap on ap.id = o.programme_id and ap.status = 'approved'
    where o.product_id = ${product.id} and o.status = 'active'`;

  const [report] = await sql<{ confidence: number | null; id: string }[]>`
    select id, confidence::float8 as confidence from public.research_reports
    where product_id = ${product.id} and status = 'complete' order by created_at desc limit 1`;
  const supportedUrls = report
    ? (await sql<{ source_url: string }[]>`
        select source_url from public.evidence where research_report_id = ${report.id} and status = 'supported'`)
      .map((r) => r.source_url)
    : [];
  const resultUrls = (await sql<{ url: string }[]>`
    select r.url from public.search_results r where r.product_id = ${product.id}
    order by r.retrieved_at desc limit 30`).map((r) => r.url);

  const result = scoreOpportunity({
    demandStrength: demand?.strength ?? 0,
    demandSignals: demand?.n ?? 0,
    commissionPercent: commission?.percent ?? null,
    flatCommissionGbp: commission?.flat ?? null,
    priceGbp: commission?.price ?? null,
    researchConfidence: report?.confidence ?? 0,
    verified: product.verification_status === "verified",
    independentSources: distinctDomains(supportedUrls),
    competition: competitionFromUrls(resultUrls),
    riskClass: product.risk_class,
  });

  await sql.begin(async (tx) => {
    const components = tx.json({ ...result.components, reasons: result.reasons } as never);
    await tx`
      insert into public.opportunity_scores (product_id, score, components, model_version, computed_at)
      values (${product.id}, ${result.score}, ${components}, ${SCORING_MODEL_VERSION}, now())
      on conflict (product_id) do update
        set score = excluded.score, components = excluded.components,
            model_version = excluded.model_version, computed_at = excluded.computed_at`;
    await tx`
      insert into public.score_history (product_id, score, components, model_version)
      values (${product.id}, ${result.score}, ${components}, ${SCORING_MODEL_VERSION})`;
  });
  await finishRun(sql, runId, { ok: true, output: result });

  // Decide whether the product deserves an article.
  const site = await mainSite(sql);
  const hasOffer = (commission?.offers ?? 0) > 0;
  const [existing] = await sql<{ id: string }[]>`
    select a.id from public.articles a join public.article_products ap on ap.article_id = a.id
    where ap.product_id = ${product.id} and a.type = 'review' and a.status <> 'rejected' limit 1`;
  let next: string;
  if (product.verification_status !== "verified") next = "not verified";
  else if (product.risk_class === "restricted") next = "restricted category: drafts need a staff request";
  else if (result.score < site.min_publish_score) next = `score below ${site.min_publish_score}`;
  else if (site.require_affiliate_offer && !hasOffer) next = "no approved affiliate offer";
  else if (existing) next = "article already exists";
  else {
    await enqueue(sql, "editorial", "editorial.draft", { product_id: product.id }, `draft:${product.id}`);
    next = "editorial.draft queued";
  }
  return { score: result.score, next };
};
