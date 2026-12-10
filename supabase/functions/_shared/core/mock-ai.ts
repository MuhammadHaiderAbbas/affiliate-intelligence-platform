// Deterministic, offline AI provider for development and tests. It reads the
// structured `context` that handlers pass alongside the prompt and returns
// well-formed JSON for each task. It never claims anything the context lacks.

import type { AiRequest, AiResult, SearchResult } from "./types.ts";

interface Claim {
  claim: string;
  sources: number[];
}

type Ctx = Record<string, unknown>;

const asCtx = (v: unknown): Ctx => (typeof v === "object" && v !== null ? (v as Ctx) : {});

function discovery(ctx: Ctx) {
  const results = (ctx.results as SearchResult[] | undefined) ?? [];
  const candidates = results
    .map((r) => {
      const m = r.title.match(/^(\S+)\s+(.+?)\s+review\b/i);
      return m ? { brand: m[1]!, name: m[2]!, reason: "Named in search results.", source_urls: [r.url] } : null;
    })
    .filter((c) => c !== null);
  return { candidates };
}

function trend(ctx: Ctx) {
  const query = String(ctx.query ?? "products");
  return { keywords: [{ keyword: `${query} 2026`, strength: 0.6 }, { keyword: `best ${query} uk`, strength: 0.4 }] };
}

function verification(ctx: Ctx) {
  const product = asCtx(ctx.product);
  const evidence = (ctx.evidence as Array<{ id: string; claim: string }> | undefined) ?? [];
  return {
    product_identity: { brand: product.brand ?? null, name: String(product.name ?? ""), confirmed: evidence.length > 0 },
    verified_claims: evidence.map((e) => ({ claim: e.claim, evidence_ids: [e.id] })),
    unsupported_claims: [],
  };
}

function editorial(ctx: Ctx) {
  const product = asCtx(ctx.product);
  const full = [product.brand, product.name].filter(Boolean).join(" ");
  const claims = (ctx.claims as Claim[] | undefined) ?? [];
  const unsupported = (ctx.unsupported as string[] | undefined) ?? [];
  const verified = claims.map((c) => `- ${c.claim.replace(/\.$/, "")} (source ${c.sources.join(", source ")}).`).join("\n");
  const body = `> This page contains affiliate links; we may earn a commission if you buy through them.

The ${full} is one of the products our research pipeline identified for this category. This review is limited to what independent sources confirm: we have not handled the product ourselves, and we say clearly where information could not be verified. Use it as a starting point and check the details that matter most to you before buying.

## What we verified

${verified || "- No claims could be verified yet."}

Each point above appeared in at least one source that we checked independently of the merchant listing. Where several sources agreed, we treated the claim as more reliable. Specifications can change between production runs, so confirm the exact model number on the retailer's page.

## Things to consider

${unsupported.length ? `We could not verify these claims: ${unsupported.join("; ")}.` : "We did not find contradictory claims in the sources we checked."} Think about how and where you will use it, whether the size suits your space, and how easy it is to return if it does not work out for you. Compare warranty terms between retailers, because they are not always the same as the manufacturer's.

## Who it suits

The ${full} suits buyers who value the verified features listed above and want a product with independent coverage. It is less suitable if you need features that our sources did not mention, because we cannot confirm they exist. If you are choosing between similar models, list the two or three features you care about most and compare them side by side.

## Verdict

Based on the evidence available, the ${full} is a reasonable option to shortlist. We will update this page when new independent information becomes available or when the product changes.`;
  return {
    title: `${full} review`,
    excerpt: `What independent sources confirm about the ${full}, and what they do not.`,
    body_md: body,
    verdict: "Worth shortlisting based on verified evidence.",
    seo_title: `${full} review`.slice(0, 70),
    seo_description: `Evidence-backed review of the ${full}: verified features, limitations and who it suits.`.slice(0, 160),
  };
}

export function mockComplete(req: AiRequest): AiResult {
  const ctx = asCtx(req.context);
  let payload: unknown;
  switch (req.task) {
    case "discovery.extract_candidates":
      payload = discovery(ctx);
      break;
    case "trend.extract_keywords":
      payload = trend(ctx);
      break;
    case "verification.verify_claims":
      payload = verification(ctx);
      break;
    case "editorial.write_review":
      payload = editorial(ctx);
      break;
    case "quality.review_article":
      payload = { issues: [] };
      break;
  }
  const text = JSON.stringify(payload);
  return {
    text,
    provider: "mock",
    model: "mock-deterministic",
    tokensIn: Math.ceil((req.system.length + req.prompt.length) / 4),
    tokensOut: Math.ceil(text.length / 4),
  };
}
