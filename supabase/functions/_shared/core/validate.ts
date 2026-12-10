// Validation of agent outputs. Models return JSON; nothing they return is used
// until it passes these checks. Unknown evidence IDs are discarded, so a model
// cannot cite evidence that does not exist.

import { InvalidModelOutputError } from "./json.ts";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function str(v: unknown, field: string, { max = 2000, required = true } = {}): string {
  if (typeof v !== "string" || (required && v.trim() === "")) {
    if (!required && (v === undefined || v === null)) return "";
    throw new InvalidModelOutputError(`Field "${field}" must be a non-empty string.`);
  }
  return v.trim().slice(0, max);
}

const optStr = (v: unknown, max = 200): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

function arr(v: unknown, field: string): unknown[] {
  if (!Array.isArray(v)) throw new InvalidModelOutputError(`Field "${field}" must be an array.`);
  return v;
}

export interface DiscoveryCandidate {
  brand: string | null;
  name: string;
  reason: string;
  source_urls: string[];
}

export function parseDiscoveryOutput(raw: unknown, maxCandidates = 10): DiscoveryCandidate[] {
  if (!isObj(raw)) throw new InvalidModelOutputError("Expected an object.");
  return arr(raw.candidates, "candidates")
    .filter(isObj)
    .slice(0, maxCandidates)
    .map((c) => ({
      brand: optStr(c.brand, 80),
      name: str(c.name, "name", { max: 160 }),
      reason: str(c.reason ?? "", "reason", { max: 500, required: false }),
      source_urls: Array.isArray(c.source_urls)
        ? c.source_urls.filter((u): u is string => typeof u === "string" && /^https?:\/\//.test(u)).slice(0, 5)
        : [],
    }));
}

export interface TrendKeyword {
  keyword: string;
  strength: number;
}

export function parseTrendOutput(raw: unknown): TrendKeyword[] {
  if (!isObj(raw)) throw new InvalidModelOutputError("Expected an object.");
  return arr(raw.keywords, "keywords")
    .filter(isObj)
    .slice(0, 20)
    .map((k) => ({
      keyword: str(k.keyword, "keyword", { max: 120 }),
      strength: typeof k.strength === "number" ? Math.min(1, Math.max(0, k.strength)) : 0.5,
    }));
}

export interface VerificationOutput {
  product_identity: { brand: string | null; name: string; confirmed: boolean };
  verified_claims: Array<{ claim: string; evidence_ids: string[] }>;
  unsupported_claims: Array<{ claim: string; reason: string }>;
}

export function parseVerificationOutput(raw: unknown, knownEvidenceIds: Set<string>): VerificationOutput {
  if (!isObj(raw)) throw new InvalidModelOutputError("Expected an object.");
  const identity = isObj(raw.product_identity) ? raw.product_identity : {};
  const out: VerificationOutput = {
    product_identity: {
      brand: optStr(identity.brand, 80),
      name: str(identity.name ?? "", "product_identity.name", { max: 160, required: false }),
      confirmed: identity.confirmed === true,
    },
    verified_claims: [],
    unsupported_claims: [],
  };
  for (const c of arr(raw.verified_claims ?? [], "verified_claims").filter(isObj)) {
    const claim = str(c.claim, "claim", { max: 500 });
    const ids = Array.isArray(c.evidence_ids)
      ? [...new Set(c.evidence_ids.filter((id): id is string => typeof id === "string" && knownEvidenceIds.has(id)))]
      : [];
    if (ids.length) out.verified_claims.push({ claim, evidence_ids: ids });
    else out.unsupported_claims.push({ claim, reason: "No valid evidence ID cited." });
  }
  for (const c of arr(raw.unsupported_claims ?? [], "unsupported_claims").filter(isObj)) {
    out.unsupported_claims.push({
      claim: str(c.claim, "claim", { max: 500 }),
      reason: str(c.reason ?? "Not supported by evidence.", "reason", { max: 300, required: false }),
    });
  }
  return out;
}

export interface EditorialOutput {
  title: string;
  excerpt: string;
  body_md: string;
  verdict: string;
  seo_title: string;
  seo_description: string;
}

export function parseEditorialOutput(raw: unknown): EditorialOutput {
  if (!isObj(raw)) throw new InvalidModelOutputError("Expected an object.");
  const title = str(raw.title, "title", { max: 120 });
  return {
    title,
    excerpt: str(raw.excerpt, "excerpt", { max: 300 }),
    body_md: str(raw.body_md, "body_md", { max: 30000 }),
    verdict: str(raw.verdict ?? "", "verdict", { max: 200, required: false }),
    seo_title: optStr(raw.seo_title, 70) ?? title.slice(0, 70),
    seo_description: optStr(raw.seo_description, 160) ?? "",
  };
}

export interface QualityReviewOutput {
  issues: Array<{ severity: "block" | "warn"; message: string }>;
}

export function parseQualityReviewOutput(raw: unknown): QualityReviewOutput {
  if (!isObj(raw)) throw new InvalidModelOutputError("Expected an object.");
  return {
    issues: arr(raw.issues ?? [], "issues")
      .filter(isObj)
      .slice(0, 20)
      .map((i) => ({
        severity: i.severity === "block" ? "block" as const : "warn" as const,
        message: str(i.message, "message", { max: 400 }),
      })),
  };
}
