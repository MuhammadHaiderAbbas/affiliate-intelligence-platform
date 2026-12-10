// One scheduled run: claim the slot, plan topics, then write -> check ->
// review -> (revise) -> publish, trying the next topic if one fails.
import type { SupabaseClient } from "@supabase/supabase-js";
import { blocking, checkDraft, productMarkers, reviewChecks } from "./checks.ts";
import { type ClaudeClient, RefusedError, type WriteInput } from "./claude.ts";
import { claimRun, getSetting, loadContext, saveArticle, slugTaken, updateRun } from "./db.ts";
import { isTopicAllowed } from "./safety.ts";
import type { Slot } from "./slot.ts";
import { findDuplicate, slugify, topicKey, wordCount } from "./text.ts";
import { articlePath, type ArticleDraft, type CheckResult, type Review, type SiteContext, type TopicCandidate } from "./types.ts";

export interface RunOptions {
  slot: Slot;
  date: string;
  dryRun: boolean;
  trigger: string;
  runUrl: string | null;
  maxTopics?: number;
  maxRevisions?: number;
  log?: (msg: string) => void;
}

export type RunOutcome =
  | { status: "skipped"; reason: string }
  | { status: "published" | "held"; articleId: string | null; title: string; path: string }
  | { status: "failed"; reason: string };

interface Rejection { title: string; reason: string }

/** Topic candidates that pass the code-side safety and duplicate filters. */
export function filterTopics(candidates: TopicCandidate[], ctx: SiteContext): { accepted: TopicCandidate[]; rejected: Rejection[] } {
  const knownSlugs = new Set(ctx.products.map((p) => p.slug));
  const existingKeys = new Set(ctx.articles.map((a) => a.topicKey).filter(Boolean));
  const existingTitles = ctx.articles.filter((a) => a.status !== "rejected").map((a) => a.title);
  const accepted: TopicCandidate[] = [];
  const rejected: Rejection[] = [];
  for (const c of candidates) {
    const text = `${c.title} ${c.primary_keyword} ${c.angle}`;
    if (!isTopicAllowed(text)) { rejected.push({ title: c.title, reason: "Blocked topic (content policy)." }); continue; }
    if (existingKeys.has(topicKey(c.title))) { rejected.push({ title: c.title, reason: "Same topic already exists." }); continue; }
    const dup = findDuplicate(c.title, c.primary_keyword, [...existingTitles, ...accepted.map((a) => a.title)]);
    if (dup) { rejected.push({ title: c.title, reason: `Too similar to "${dup}".` }); continue; }
    const products = c.product_slugs.filter((s) => knownSlugs.has(s));
    if (ctx.products.length > 0 && products.length === 0) { rejected.push({ title: c.title, reason: "No matching products." }); continue; }
    accepted.push({ ...c, product_slugs: products.slice(0, 4) });
  }
  return { accepted, rejected };
}

/** Internal link targets the writer may use: related articles, products and categories. */
export function internalLinks(ctx: SiteContext, topic: TopicCandidate): Array<{ title: string; path: string }> {
  const related = ctx.articles
    .filter((a) => a.status === "published")
    .map((a) => ({ a, score: topicOverlap(a.title, `${topic.title} ${topic.primary_keyword}`) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, 8)
    .map(({ a }) => ({ title: a.title, path: articlePath(a.type, a.slug) }));
  const featured = ctx.products.filter((p) => topic.product_slugs.includes(p.slug));
  const products = featured.map((p) => ({ title: `${p.brand ? `${p.brand} ` : ""}${p.name}`, path: `/products/${p.slug}/` }));
  const categorySlugs = new Set(featured.map((p) => p.categorySlug).filter(Boolean));
  const categories = ctx.categories.filter((c) => categorySlugs.has(c.slug)).map((c) => ({ title: c.name, path: `/categories/${c.slug}/` }));
  return [...related, ...products, ...categories];
}

function topicOverlap(a: string, b: string): number {
  const x = new Set(a.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
  return b.toLowerCase().split(/\W+/).filter((w) => x.has(w)).length;
}

export async function runOnce(sb: SupabaseClient, claude: ClaudeClient, opts: RunOptions): Promise<RunOutcome> {
  const log = opts.log ?? console.log;
  const maxTopics = opts.maxTopics ?? 3;
  const maxRevisions = opts.maxRevisions ?? 2;

  if (await getSetting(sb, "emergency.stop", false)) return { status: "skipped", reason: "Emergency stop is on." };
  if (!(await getSetting(sb, "articles.enabled", true))) return { status: "skipped", reason: "AI articles are switched off (articles.enabled)." };
  const autopublish = await getSetting(sb, "articles.autopublish", true);

  let runId = "dry-run";
  if (!opts.dryRun) {
    const claim = await claimRun(sb, opts.date, opts.slot, { model: claude.model, trigger: opts.trigger, runUrl: opts.runUrl });
    if ("skip" in claim) return { status: "skipped", reason: claim.skip };
    runId = claim.run.id;
    log(`Claimed ${opts.slot} slot for ${opts.date} (attempt ${claim.run.attempts}).`);
  }

  const rejected: Rejection[] = [];
  const finish = async (patch: Record<string, unknown>) => {
    if (opts.dryRun) return;
    await updateRun(sb, runId, {
      ...patch, rejected_topics: rejected, finished_at: new Date().toISOString(),
      calls: claude.usage.calls, tokens_in: claude.usage.inputTokens, tokens_out: claude.usage.outputTokens,
    });
  };

  try {
    const ctx = await loadContext(sb);
    log(`Loaded ${ctx.products.length} products and ${ctx.articles.length} existing articles.`);
    const plan = await claude.planTopics({
      products: ctx.products.slice(0, 150),
      categories: ctx.categories.map((c) => c.name),
      recentTitles: ctx.articles.slice(0, 300).map((a) => a.title),
      date: opts.date,
      slot: opts.slot,
      count: 6,
    });
    const { accepted, rejected: filtered } = filterTopics(plan.candidates, ctx);
    rejected.push(...filtered);
    log(`Topics: ${accepted.length} accepted, ${filtered.length} filtered out.`);

    for (const topic of accepted.slice(0, maxTopics)) {
      log(`Writing: ${topic.title}`);
      const result = await attemptTopic(claude, ctx, topic, maxRevisions, log);
      if ("reason" in result) {
        rejected.push({ title: topic.title, reason: result.reason });
        log(`  Rejected: ${result.reason}`);
        continue;
      }
      const { draft, review, checks, input } = result;
      const type = topic.type;
      let slug = slugify(draft.title, 70);
      if (opts.dryRun) {
        log(`  Dry run: would publish ${articlePath(type, slug)}`);
        console.log(JSON.stringify({ draft, review }, null, 2));
        return { status: autopublish ? "published" : "held", articleId: null, title: draft.title, path: articlePath(type, slug) };
      }
      if (await slugTaken(sb, type, slug)) slug = `${slug}-${opts.date.replace(/-/g, "")}`;
      const path = articlePath(type, slug);
      const used = new Set(productMarkers(draft.body_md));
      const products = input.products.filter((p) => used.has(p.slug));
      const cover = products.find((p) => p.slug === draft.cover_product_slug && p.imageUrl) ?? products.find((p) => p.imageUrl);
      const articleId = await saveArticle(sb, {
        draft, type, slug, path,
        topicKey: topicKey(topic.title),
        primaryKeyword: topic.primary_keyword,
        products,
        coverImageUrl: cover?.imageUrl ?? null,
        review, checks,
        publish: autopublish,
        model: claude.model,
        readingMinutes: Math.max(1, Math.round(wordCount(draft.body_md) / 220)),
        runId,
      });
      const status = autopublish ? "published" : "held";
      await finish({ status, article_id: articleId, topic: topic.title, review_scores: review.scores });
      log(`  ${autopublish ? "Published" : "Saved for staff approval"}: ${path}`);
      return { status, articleId, title: draft.title, path };
    }
    const reason = accepted.length === 0 ? "No suitable new topic was found." : "Every topic tried failed review.";
    await finish({ status: "failed", error: reason });
    return { status: "failed", reason };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    await finish({ status: "failed", error: reason.slice(0, 2000) });
    return { status: "failed", reason };
  }
}

type Attempt =
  | { draft: ArticleDraft; review: Review; checks: CheckResult[]; input: WriteInput }
  | { reason: string };

async function attemptTopic(claude: ClaudeClient, ctx: SiteContext, topic: TopicCandidate, maxRevisions: number, log: (m: string) => void): Promise<Attempt> {
  const products = ctx.products.filter((p) => topic.product_slugs.includes(p.slug));
  const links = internalLinks(ctx, topic);
  const input: WriteInput = { topic, products, internalLinks: links };
  const checkCtx = { productSlugs: new Set(products.map((p) => p.slug)), allowedPaths: new Set(links.map((l) => l.path)) };
  try {
    let draft = await claude.writeArticle(input);
    for (let round = 0; ; round++) {
      const checks = checkDraft(draft, checkCtx);
      const failedChecks = blocking(checks);
      let feedback = failedChecks.map((c) => `Fix: ${c.message}`);
      let review: Review | null = null;
      if (failedChecks.every((c) => c.key !== "content_policy")) {
        review = await claude.reviewArticle(input, draft);
        log(`  Review round ${round + 1}: ${review.verdict} (${JSON.stringify(review.scores)})`);
        if (review.sensitive_topic || review.verdict === "reject") {
          return { reason: `Reviewer rejected: ${review.sensitive_details || review.summary}` };
        }
        const verdict = reviewChecks(review);
        if (verdict.approved && failedChecks.length === 0) return { draft, review, checks: [...checks, ...verdict.checks], input };
        feedback = [...feedback, ...review.factual_issues.map((f) => `Factual issue: ${f}`), ...review.required_changes];
      } else {
        // A blocked topic is never "fixed" by a rewrite.
        return { reason: failedChecks.find((c) => c.key === "content_policy")!.message };
      }
      if (round >= maxRevisions) return { reason: `Still failing after ${maxRevisions} revisions: ${feedback.slice(0, 3).join(" | ")}` };
      if (feedback.length === 0) feedback = ["Raise the weakest review scores to at least 7."];
      log(`  Revising (${feedback.length} points).`);
      draft = await claude.writeArticle(input, { draft, feedback });
    }
  } catch (e) {
    if (e instanceof RefusedError) return { reason: "The model declined this topic." };
    throw e;
  }
}
