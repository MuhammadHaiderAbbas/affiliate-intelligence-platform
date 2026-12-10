import type { GateInput } from "../core/quality-gate.ts";
import type { RiskClass } from "../core/types.ts";
import type { Sql } from "../db.ts";
import { envFlag } from "../env.ts";

export interface ArticleForGate {
  id: string;
  type: string;
  slug: string;
  title: string;
  body_md: string;
  status: string;
  current_version: number;
  revision_count: number;
  quality_status: string;
  quality_checked_version: number | null;
}

export async function loadArticle(sql: Sql, id: string): Promise<ArticleForGate | null> {
  const [row] = await sql<ArticleForGate[]>`
    select id, type, slug, title, body_md, status, current_version, revision_count, quality_status, quality_checked_version
    from public.articles where id = ${id}`;
  return row ?? null;
}

const RISK_ORDER: RiskClass[] = ["standard", "sensitive", "regulated", "restricted"];

/** Gather the facts the deterministic quality gate needs, straight from the database. */
export async function gateInputFor(sql: Sql, article: ArticleForGate, requestedByHuman: boolean): Promise<GateInput & {
  productIds: string[];
}> {
  const sources = await sql<{ url: string; evidence_status: string | null; provider: string | null }[]>`
    select s.url, e.status as evidence_status, e.source_provider as provider
    from public.article_sources s left join public.evidence e on e.id = s.evidence_id
    where s.article_id = ${article.id} order by s.position`;
  const products = await sql<{ id: string; risk_class: RiskClass; confidence: number | null }[]>`
    select p.id, coalesce(c.risk_class, 'standard') as risk_class,
           (select r.confidence::float8 from public.research_reports r
             where r.product_id = p.id and r.status = 'complete' order by r.created_at desc limit 1) as confidence
    from public.article_products ap
    join public.products p on p.id = ap.product_id
    left join public.categories c on c.id = p.category_id
    where ap.article_id = ${article.id}`;
  const offers = await sql<{ last_checked_at: string | null }[]>`
    select o.last_checked_at::text from public.product_offers o
    where o.status = 'active' and o.product_id in (select product_id from public.article_products where article_id = ${article.id})`;

  // The strictest category and the weakest research decide.
  const riskClass = products.reduce<RiskClass>(
    (worst, p) => (RISK_ORDER.indexOf(p.risk_class) > RISK_ORDER.indexOf(worst) ? p.risk_class : worst),
    "standard",
  );
  const confidences = products.map((p) => p.confidence);
  const researchConfidence = confidences.length && confidences.every((c) => c != null)
    ? Math.min(...(confidences as number[]))
    : null;

  return {
    title: article.title,
    bodyMd: article.body_md,
    sources: sources.map((s) => ({ url: s.url, evidenceStatus: s.evidence_status, provider: s.provider })),
    researchConfidence,
    riskClass,
    offerCheckedAt: offers.map((o) => o.last_checked_at),
    requestedByHuman,
    allowMockEvidence: envFlag("ALLOW_MOCK_PUBLISH"),
    now: new Date(),
    productIds: products.map((p) => p.id),
  };
}
