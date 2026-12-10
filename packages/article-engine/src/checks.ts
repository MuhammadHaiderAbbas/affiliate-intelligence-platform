// Deterministic publication checks. They run on every draft before and after
// the AI review; any failing "block" check stops publication whatever the
// reviewer said.
import { findSensitiveTerms } from "./safety.ts";
import { wordCount } from "./text.ts";
import type { ArticleDraft, CheckResult, Review } from "./types.ts";

export const LIMITS = {
  minWords: 900,
  maxWords: 3200,
  minHeadings: 3,
  seoTitle: [30, 60] as const,
  seoDescription: [110, 165] as const,
  title: [25, 80] as const,
  excerptMax: 240,
  faq: [3, 6] as const,
  tags: [2, 8] as const,
};

const BANNED_PHRASES = [
  "guaranteed", "risk-free", "risk free", "100% safe", "miracle", "cures", "clinically proven",
  "best price guaranteed", "lowest price", "as an ai", "language model", "lorem ipsum", "[insert", "tbd", "todo",
];

const PRODUCT_MARKER = /\[\[product:([a-z0-9-]+)\]\]/g;
const LINK = /\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export interface CheckContext {
  productSlugs: Set<string>;
  allowedPaths: Set<string>;
}

export function productMarkers(body: string): string[] {
  return [...body.matchAll(PRODUCT_MARKER)].map((m) => m[1]!);
}

export function linksIn(body: string): string[] {
  return [...body.matchAll(LINK)].map((m) => m[2]!);
}

const within = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max;

export function checkDraft(draft: ArticleDraft, ctx: CheckContext): CheckResult[] {
  const results: CheckResult[] = [];
  const add = (key: string, passed: boolean, message: string, severity: "block" | "warn" = "block") =>
    results.push({ key, passed, severity, message });

  const allText = [
    draft.title, draft.seo_title, draft.seo_description, draft.excerpt, draft.body_md,
    ...draft.faq.flatMap((f) => [f.question, f.answer]), ...draft.tags,
  ].join("\n");

  const sensitive = findSensitiveTerms(allText);
  add("content_policy", sensitive.length === 0,
    sensitive.length === 0 ? "No blocked topics found." : `Blocked terms: ${sensitive.map((s) => `${s.term} (${s.category})`).join(", ")}.`);

  const lower = allText.toLowerCase();
  const banned = BANNED_PHRASES.filter((p) =>
    new RegExp(`(^|[^a-z])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z])`).test(lower));
  add("banned_phrases", banned.length === 0, banned.length === 0 ? "No banned phrases." : `Banned phrases: ${banned.join(", ")}.`);

  const words = wordCount(draft.body_md);
  add("word_count", words >= LIMITS.minWords && words <= LIMITS.maxWords, `${words} words (needs ${LIMITS.minWords}-${LIMITS.maxWords}).`);

  const headings = (draft.body_md.match(/^##\s+\S/gm) ?? []).length;
  add("structure", headings >= LIMITS.minHeadings, `${headings} H2 sections (needs at least ${LIMITS.minHeadings}).`);
  add("no_h1_in_body", !/^#\s/m.test(draft.body_md), "The page title is the only H1.");

  add("title_length", within(draft.title.length, LIMITS.title), `Title is ${draft.title.length} characters.`);
  add("seo_title", within(draft.seo_title.length, LIMITS.seoTitle), `SEO title is ${draft.seo_title.length} characters (30-60).`);
  add("seo_description", within(draft.seo_description.length, LIMITS.seoDescription),
    `Meta description is ${draft.seo_description.length} characters (110-165).`);
  add("excerpt", draft.excerpt.length > 0 && draft.excerpt.length <= LIMITS.excerptMax, `Excerpt is ${draft.excerpt.length} characters.`);
  add("faq", within(draft.faq.length, LIMITS.faq) && draft.faq.every((f) => f.question.trim() && f.answer.trim()),
    `${draft.faq.length} FAQ entries (3-6).`);
  add("tags", within(draft.tags.length, LIMITS.tags), `${draft.tags.length} tags.`, "warn");

  const markers = productMarkers(draft.body_md);
  const unknown = markers.filter((s) => !ctx.productSlugs.has(s));
  add("product_markers", unknown.length === 0, unknown.length === 0 ? `${markers.length} product cards.` : `Unknown products: ${unknown.join(", ")}.`);
  add("monetised", markers.length > 0 || ctx.productSlugs.size === 0,
    markers.length > 0 ? "Article features products with affiliate offers." : "No product cards in the article.", "warn");

  const links = linksIn(draft.body_md);
  const external = links.filter((l) => /^[a-z]+:/i.test(l) || l.startsWith("//"));
  add("no_external_links", external.length === 0,
    external.length === 0 ? "No external links (offers go through product cards)." : `External links: ${external.join(", ")}.`);
  const badInternal = links.filter((l) => !external.includes(l) && !ctx.allowedPaths.has(l.split("#")[0]!));
  add("internal_links_valid", badInternal.length === 0,
    badInternal.length === 0 ? `${links.length} internal links, all valid.` : `Links to pages that do not exist: ${badInternal.join(", ")}.`);
  add("internal_links_present", links.length >= 2 || ctx.allowedPaths.size < 3,
    `${links.length} internal links (aim for at least 2).`, "warn");

  add("no_raw_html", !/<\s*(script|iframe|style|object|embed|form)\b/i.test(draft.body_md), "No raw HTML.");
  return results;
}

export const blocking = (results: CheckResult[]) => results.filter((r) => !r.passed && r.severity === "block");

/** Turns the AI review into check rows, and decides if it approves publication. */
export function reviewChecks(review: Review): { approved: boolean; checks: CheckResult[] } {
  const s = review.scores;
  const minScore = Math.min(s.accuracy, s.helpfulness, s.originality, s.readability, s.seo);
  const checks: CheckResult[] = [
    { key: "ai_review_verdict", passed: review.verdict === "approve", severity: "block", message: `Reviewer verdict: ${review.verdict}. ${review.summary}` },
    { key: "ai_review_safety", passed: !review.sensitive_topic, severity: "block",
      message: review.sensitive_topic ? `Reviewer flagged a forbidden topic: ${review.sensitive_details}` : "Reviewer found no forbidden topics." },
    { key: "ai_review_accuracy", passed: s.accuracy >= 8 && review.factual_issues.length === 0, severity: "block",
      message: review.factual_issues.length ? `Factual issues: ${review.factual_issues.join(" | ")}` : `Accuracy ${s.accuracy}/10.` },
    { key: "ai_review_quality", passed: minScore >= 7, severity: "block",
      message: `Scores: accuracy ${s.accuracy}, helpfulness ${s.helpfulness}, originality ${s.originality}, readability ${s.readability}, SEO ${s.seo}, monetisation ${s.monetisation}.` },
  ];
  return { approved: checks.every((c) => c.passed), checks };
}
