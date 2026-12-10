import { agentRole, finishRun, requireEnabled, startRun } from "../agents/registry.ts";
import { runQualityGate } from "../core/quality-gate.ts";
import { slugify } from "../core/dedupe.ts";
import { PermanentError } from "../core/types.ts";
import { audit, type Sql } from "../db.ts";
import { env } from "../env.ts";
import { enqueue } from "../queue.ts";
import { emergencyStop, mainSite, policyRules } from "../settings.ts";
import { gateInputFor, loadArticle } from "./gate.ts";
import { type JobHandler, payloadString, TYPE_PATHS } from "./common.ts";

const isStaff = (requestedBy: string) => requestedBy.startsWith("user:");

async function closePublishingJob(sql: Sql, articleId: string, status: "published" | "blocked" | "failed", reason: string | null) {
  await sql`
    update public.publishing_jobs set status = ${status}, reason = ${reason}, completed_at = now()
    where id = (select id from public.publishing_jobs where article_id = ${articleId} and status = 'pending'
                order by created_at desc limit 1)`;
}

/** Ask GitHub Actions to rebuild the static site, at most once every few minutes. */
export async function requestRebuild(sql: Sql, reason: string): Promise<void> {
  await enqueue(sql, "publishing", "publishing.rebuild", { reason }, "rebuild", 120);
}

/**
 * publishing.publish: the deterministic publication controller. No AI is
 * involved: it re-checks every rule against fresh data and only then
 * publishes, in a single transaction.
 */
export const publishingPublish: JobHandler = async ({ sql, job }) => {
  const article = await loadArticle(sql, payloadString(job, "article_id"));
  if (!article) throw new PermanentError("Article not found.");
  const requestedBy = typeof job.payload.requested_by === "string" ? job.payload.requested_by : "system";

  const role = await agentRole(sql, "publishing");
  requireEnabled(role);
  const runId = await startRun(sql, role, "publishing.publish", job.id, { article_id: article.id, requested_by: requestedBy });

  const block = async (reason: string, detail: Record<string, unknown> = {}) => {
    await sql`insert into public.publication_events (article_id, event, detail)
              values (${article.id}, 'blocked', ${sql.json({ reason, requested_by: requestedBy, ...detail } as never)})`;
    await closePublishingJob(sql, article.id, "blocked", reason);
    await finishRun(sql, runId, { ok: true, output: { blocked: reason, ...detail } });
    return { blocked: reason };
  };

  if (await emergencyStop(sql)) return await block("Emergency stop is active.");
  if (!["approved", "published"].includes(article.status)) return await block(`Article status is ${article.status}.`);
  if (article.quality_status !== "passed" || article.quality_checked_version !== article.current_version) {
    return await block("The current version has not passed the quality check.");
  }
  if (!isStaff(requestedBy) && !(await mainSite(sql)).autopublish_enabled) {
    return await block("Auto-publishing is disabled; a staff member must request publication.");
  }
  const input = await gateInputFor(sql, article, isStaff(requestedBy));
  const gate = runQualityGate(input, await policyRules(sql));
  if (!gate.passed) {
    const failed = gate.checks.filter((c) => !c.passed && c.severity === "block");
    return await block("Quality gate failed at publication time.", { failed: failed.map((c) => c.key) });
  }
  const [unusable] = await sql`
    select 1 from public.products where id = any(${input.productIds}::uuid[]) and status in ('rejected', 'archived')`;
  if (unusable) return await block("A linked product is rejected or archived.");

  const path = `/${TYPE_PATHS[article.type] ?? "reviews"}/${article.slug}/`;
  const wasPublished = article.status === "published";
  await sql.begin(async (tx) => {
    await tx`update public.articles set status = 'published', published_at = coalesce(published_at, now())
             where id = ${article.id} and current_version = ${article.current_version}`;
    await tx`
      insert into public.published_pages (article_id, path, published_version, published_at, unpublished_at)
      values (${article.id}, ${path}, ${article.current_version}, now(), null)
      on conflict (article_id) do update
        set path = excluded.path, published_version = excluded.published_version,
            published_at = excluded.published_at, unpublished_at = null`;
    await tx`insert into public.publication_events (article_id, event, detail)
             values (${article.id}, ${wasPublished ? "updated" : "published"},
                     ${tx.json({ version: article.current_version, requested_by: requestedBy, path } as never)})`;
    await tx`update public.products set status = 'published', published_at = coalesce(published_at, now())
             where id = any(${input.productIds}::uuid[]) and status in ('verified', 'published')`;
    await tx`update public.categories set status = 'published'
             where status = 'draft' and (risk_class <> 'restricted' or ${isStaff(requestedBy)})
               and id in (select category_id from public.products where id = any(${input.productIds}::uuid[]))`;
    // Tracked /go/ links for approved programmes with https offer URLs.
    const offers = await tx<{ offer_id: string; programme_id: string; url: string; product_slug: string; merchant_slug: string }[]>`
      select o.id as offer_id, o.programme_id, o.url, p.slug as product_slug, m.slug as merchant_slug
      from public.product_offers o
      join public.products p on p.id = o.product_id
      join public.merchants m on m.id = o.merchant_id
      join public.affiliate_programmes ap on ap.id = o.programme_id and ap.status = 'approved'
      where o.product_id = any(${input.productIds}::uuid[]) and o.status = 'active' and o.url like 'https://%'
        and not exists (select 1 from public.affiliate_links l where l.offer_id = o.id)`;
    for (const o of offers) {
      const slug = slugify(`${o.product_slug}-${o.merchant_slug}`, 60);
      await tx`insert into public.affiliate_links (slug, offer_id, programme_id, destination_url)
               values (${slug}, ${o.offer_id}, ${o.programme_id}, ${o.url})
               on conflict (slug) do nothing`;
    }
  });
  await closePublishingJob(sql, article.id, "published", null);
  await audit(sql, requestedBy, wasPublished ? "article.republished" : "article.published", "article", article.id,
    { version: article.current_version, path });
  await finishRun(sql, runId, { ok: true, output: { path, version: article.current_version } });
  await requestRebuild(sql, `published ${path}`);
  return { published: path, version: article.current_version };
};

/** emergency.unpublish: take an article offline immediately (emergency queue). */
export const emergencyUnpublish: JobHandler = async ({ sql, job }) => {
  const article = await loadArticle(sql, payloadString(job, "article_id"));
  if (!article) throw new PermanentError("Article not found.");
  const reason = typeof job.payload.reason === "string" ? job.payload.reason.slice(0, 500) : "Unpublished by staff.";
  const requestedBy = typeof job.payload.requested_by === "string" ? job.payload.requested_by : "system";
  if (article.status !== "published") return { skipped: `article is ${article.status}` };

  await sql.begin(async (tx) => {
    await tx`update public.articles set status = 'archived' where id = ${article.id}`;
    await tx`update public.published_pages set unpublished_at = now() where article_id = ${article.id}`;
    await tx`insert into public.publication_events (article_id, event, detail)
             values (${article.id}, 'unpublished', ${tx.json({ reason, requested_by: requestedBy } as never)})`;
    // Products stay public only while another published article covers them.
    await tx`
      update public.products p set status = 'verified'
      where p.status = 'published'
        and p.id in (select product_id from public.article_products where article_id = ${article.id})
        and not exists (select 1 from public.article_products ap join public.articles a on a.id = ap.article_id
                        where ap.product_id = p.id and a.status = 'published')`;
  });
  await audit(sql, requestedBy, "article.unpublished", "article", article.id, { reason });
  await requestRebuild(sql, `unpublished ${article.slug}`);
  return { unpublished: article.id };
};

/**
 * publishing.rebuild: trigger the deploy-web workflow through a GitHub
 * repository_dispatch event. Optional: the workflow also runs on a schedule.
 */
export const publishingRebuild: JobHandler = async () => {
  const token = env("GITHUB_DISPATCH_TOKEN");
  const repository = env("GITHUB_REPOSITORY");
  if (!token || !repository) return { skipped: "GITHUB_DISPATCH_TOKEN or GITHUB_REPOSITORY not set" };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new PermanentError("GITHUB_REPOSITORY must look like owner/repo.");
  const response = await fetch(`https://api.github.com/repos/${repository}/dispatches`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "affiliate-intelligence-platform",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({ event_type: "content-changed" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 204) return { dispatched: true };
  const text = (await response.text()).slice(0, 300);
  if (response.status >= 500 || response.status === 429) throw new Error(`GitHub returned ${response.status}: ${text}`);
  throw new PermanentError(`GitHub returned ${response.status}: ${text}`);
};
