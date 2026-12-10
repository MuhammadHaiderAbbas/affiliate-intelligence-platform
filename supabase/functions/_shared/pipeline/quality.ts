import { agentRole, requireEnabled, requireTool } from "../agents/registry.ts";
import { runAi } from "../agents/run-ai.ts";
import { type CheckResult, runQualityGate } from "../core/quality-gate.ts";
import { wrapUntrusted } from "../core/sanitize.ts";
import { parseQualityReviewOutput, type VerificationOutput } from "../core/validate.ts";
import { PermanentError } from "../core/types.ts";
import { enqueue } from "../queue.ts";
import { getSetting, mainSite, policyRules } from "../settings.ts";
import { gateInputFor, loadArticle } from "./gate.ts";
import { type JobHandler, payloadString } from "./common.ts";

/** Failures a rewrite cannot fix: they need new research or a person. */
const NOT_FIXABLE_BY_REWRITE = new Set([
  "sources_verified",
  "min_independent_sources",
  "research_confidence",
  "no_mock_evidence",
]);

/** quality.check: deterministic gate plus an AI accuracy review of one article version. */
export const qualityCheck: JobHandler = async ({ sql, job }) => {
  const article = await loadArticle(sql, payloadString(job, "article_id"));
  if (!article) throw new PermanentError("Article not found.");
  if (["published", "archived", "rejected"].includes(article.status)) return { skipped: `article is ${article.status}` };
  if (article.quality_checked_version === article.current_version && article.quality_status !== "pending") {
    return { skipped: "this version was already checked" };
  }
  const version = article.current_version;

  const role = await agentRole(sql, "quality");
  requireEnabled(role);
  requireTool(role, "evidence.read");

  // Approval is about the content. Restricted categories are enforced again at
  // publication time, where only a staff request can pass.
  const input = await gateInputFor(sql, article, true);
  const gate = runQualityGate(input, await policyRules(sql));
  const checks: CheckResult[] = gate.checks.map((c) =>
    c.key === "restricted_category" && input.riskClass === "restricted"
      ? { ...c, passed: true, severity: "warn", message: "Restricted category: never auto-published; a staff member must request publication." }
      : c
  );

  // The AI review only runs on content that passed the deterministic gate.
  if (gate.passed) {
    const claims = (await sql<{ verification: VerificationOutput | null }[]>`
      select r.verification from public.research_reports r
      where r.product_id = any(${input.productIds}::uuid[]) and r.status = 'complete'`)
      .flatMap((r) => r.verification?.verified_claims.map((c) => c.claim) ?? []);
    const { value: review } = await runAi(sql, {
      task: "quality.review_article",
      prompt: [
        "Verified claims:",
        ...claims.map((c) => `- ${c}`),
        "Article to review:",
        wrapUntrusted("article", { title: article.title, body: article.body_md }, 30000),
      ].join("\n\n"),
      context: { article_id: article.id, version },
      jobId: job.id,
      parse: parseQualityReviewOutput,
    });
    review.issues.forEach((issue, index) =>
      checks.push({ key: `ai_review_${index + 1}`, passed: false, severity: issue.severity, message: issue.message })
    );
  }

  const blocking = checks.filter((c) => !c.passed && c.severity === "block");
  const passed = blocking.length === 0;
  const maxRevisions = await getSetting<number>(sql, "editorial.max_revisions", 1);
  const fixable = !passed && blocking.every((c) => !NOT_FIXABLE_BY_REWRITE.has(c.key)) &&
    article.revision_count < maxRevisions;

  const status = passed ? "approved" : fixable ? "in_review" : "rejected";
  await sql.begin(async (tx) => {
    await tx`delete from public.article_checks where article_id = ${article.id} and article_version = ${version}`;
    for (const c of checks) {
      await tx`insert into public.article_checks (article_id, article_version, check_key, passed, severity, message)
               values (${article.id}, ${version}, ${c.key}, ${c.passed}, ${c.severity}, ${c.message})`;
      await tx`insert into public.policy_decisions (article_id, article_version, rule_key, decision, detail)
               values (${article.id}, ${version}, ${c.key}, ${c.passed ? "pass" : c.severity}, ${c.message})`;
    }
    await tx`update public.articles
                set quality_status = ${passed ? "passed" : "failed"}, quality_checked_version = ${version}, status = ${status}
              where id = ${article.id} and current_version = ${version}`;
  });

  let next = status;
  if (fixable) {
    const [productId] = input.productIds;
    if (productId) {
      await enqueue(sql, "editorial", "editorial.draft",
        { product_id: productId, article_id: article.id, feedback: blocking.map((c) => c.message) },
        `revise:${article.id}:v${version}`);
      next = "revision queued";
    }
  } else if (passed && input.riskClass !== "restricted") {
    const site = await mainSite(sql);
    if (site.autopublish_enabled) {
      await sql`insert into public.publishing_jobs (article_id, requested_by) values (${article.id}, 'system:autopublish')`;
      await enqueue(sql, "publishing", "publishing.publish",
        { article_id: article.id, requested_by: "system:autopublish" }, `publish:${article.id}`);
      next = "publication queued";
    }
  }
  return { version, passed, blocking: blocking.map((c) => c.key), next };
};
