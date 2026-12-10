import { agentRole, requireEnabled, requireTool } from "../agents/registry.ts";
import { runAi } from "../agents/run-ai.ts";
import { slugify } from "../core/dedupe.ts";
import { ensureDisclosure } from "../core/disclosure.ts";
import { sanitizeUntrusted } from "../core/sanitize.ts";
import { parseEditorialOutput } from "../core/validate.ts";
import { PermanentError } from "../core/types.ts";
import type { VerificationOutput } from "../core/validate.ts";
import type { Sql } from "../db.ts";
import { enqueue } from "../queue.ts";
import { mainSite } from "../settings.ts";
import { fullName, type JobHandler, loadProduct, payloadString } from "./common.ts";

async function uniqueArticleSlug(sql: Sql, base: string): Promise<string> {
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const [taken] = await sql`select 1 from public.articles where type = 'review' and slug = ${slug}`;
    if (!taken) return slug;
  }
  throw new Error(`Could not find a free article slug for ${base}.`);
}

interface ArticleRow {
  id: string;
  status: string;
  current_version: number;
  revision_count: number;
}

interface SourceRow {
  evidence_id: string;
  url: string;
  title: string | null;
}

/** editorial.draft: write (or revise) a review from verified claims only. */
export const editorialDraft: JobHandler = async ({ sql, job }) => {
  const product = await loadProduct(sql, payloadString(job, "product_id"));
  const articleId = typeof job.payload.article_id === "string" ? job.payload.article_id : null;
  const feedback = Array.isArray(job.payload.feedback)
    ? job.payload.feedback.filter((f): f is string => typeof f === "string").slice(0, 10)
    : [];

  const role = await agentRole(sql, "editorial");
  requireEnabled(role);
  requireTool(role, "evidence.read");
  requireTool(role, "articles.draft");

  let article: ArticleRow | undefined;
  if (articleId) {
    [article] = await sql<ArticleRow[]>`
      select id, status, current_version, revision_count from public.articles where id = ${articleId}`;
    if (!article) throw new PermanentError(`Article ${articleId} not found.`);
    if (["published", "archived"].includes(article.status)) return { skipped: `article is ${article.status}` };
  }

  const [report] = await sql<{ id: string; verification: VerificationOutput | null }[]>`
    select id, verification from public.research_reports
    where product_id = ${product.id} and status = 'complete' order by created_at desc limit 1`;
  if (!report?.verification) throw new PermanentError("No completed research report to write from.");

  // Number the supported sources; the article may cite only these.
  const sources = await sql<SourceRow[]>`
    select distinct on (source_url) id as evidence_id, source_url as url, source_title as title
    from public.evidence where research_report_id = ${report.id} and status = 'supported'
    order by source_url, created_at`;
  if (sources.length === 0) throw new PermanentError("No supported evidence to cite.");
  const numberOf = new Map<string, number>();
  const evidenceUrl = new Map(
    (await sql<{ id: string; source_url: string }[]>`
      select id, source_url from public.evidence where research_report_id = ${report.id}`).map((e) => [e.id, e.source_url]),
  );
  sources.forEach((s, i) => numberOf.set(s.url, i + 1));

  const claims = report.verification.verified_claims.map((c) => ({
    claim: sanitizeUntrusted(c.claim, 400),
    sources: [...new Set(c.evidence_ids.map((id) => numberOf.get(evidenceUrl.get(id) ?? "")).filter((n): n is number => !!n))],
  })).filter((c) => c.sources.length > 0);
  const unsupported = report.verification.unsupported_claims.map((c) => sanitizeUntrusted(c.claim, 300));

  const prompt = [
    `Product: ${fullName(product)}${product.category_name ? ` (category: ${product.category_name})` : ""}`,
    "Verified claims (cite as source N):",
    ...claims.map((c) => `- ${c.claim} [source ${c.sources.join(", source ")}]`),
    unsupported.length ? `Claims we could not verify:\n${unsupported.map((c) => `- ${c}`).join("\n")}` : "",
    feedback.length ? `Fix these problems found by the quality check:\n${feedback.map((f) => `- ${f}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  const { value: draft } = await runAi(sql, {
    task: "editorial.write_review",
    prompt,
    context: { product: { brand: product.brand, name: product.name }, claims, unsupported, feedback },
    jobId: job.id,
    parse: parseEditorialOutput,
    maxTokens: 4000,
  });
  const body = ensureDisclosure(draft.body_md);
  const site = await mainSite(sql);
  const newSlug = article ? null : await uniqueArticleSlug(sql, slugify(`${fullName(product)} review`));

  const result = await sql.begin(async (tx) => {
    let id: string;
    let version: number;
    if (article) {
      version = article.current_version + 1;
      id = article.id;
      await tx`
        update public.articles
           set title = ${draft.title}, excerpt = ${draft.excerpt}, body_md = ${body},
               seo_title = ${draft.seo_title}, seo_description = ${draft.seo_description || null},
               current_version = ${version}, revision_count = revision_count + 1,
               status = 'in_review', quality_status = 'pending'
         where id = ${id}`;
      await tx`delete from public.article_sources where article_id = ${id}`;
    } else {
      version = 1;
      const [row] = await tx<{ id: string }[]>`
        insert into public.articles (site_id, type, title, slug, excerpt, body_md, seo_title, seo_description,
                                     status, author_label)
        values (${site.site_id}, 'review', ${draft.title}, ${newSlug}, ${draft.excerpt}, ${body}, ${draft.seo_title},
                ${draft.seo_description || null}, 'in_review', 'Editorial team')
        returning id`;
      id = row!.id;
    }
    await tx`insert into public.article_versions (article_id, version, title, body_md, created_by)
             values (${id}, ${version}, ${draft.title}, ${body}, 'agent:editorial')`;
    await tx`insert into public.article_products (article_id, product_id, position, verdict)
             values (${id}, ${product.id}, 1, ${draft.verdict || null})
             on conflict (article_id, product_id) do update set verdict = excluded.verdict`;
    for (const [index, s] of sources.entries()) {
      await tx`insert into public.article_sources (article_id, evidence_id, position, url, title)
               values (${id}, ${s.evidence_id}, ${index + 1}, ${s.url}, ${s.title})`;
    }
    return { id, version };
  });

  await enqueue(sql, "editorial", "quality.check", { article_id: result.id }, `quality:${result.id}:v${result.version}`);
  return { article_id: result.id, version: result.version, revision: Boolean(article) };
};
