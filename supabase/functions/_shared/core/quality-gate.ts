// Deterministic quality gate used by the quality controller and, again, by
// the publication controller immediately before anything goes live. AI agents
// cannot change these checks or approve their own failed work.

import { distinctDomains } from "./domains.ts";
import type { RiskClass } from "./types.ts";

export type Severity = "block" | "warn";

export interface PolicyRule {
  key: string;
  severity: Severity;
  enabled: boolean;
  config: Record<string, unknown>;
}

export interface GateSource {
  url: string;
  /** Status of the linked evidence row (null when the source is not evidence). */
  evidenceStatus: string | null;
  /** Search provider that produced the evidence. */
  provider: string | null;
}

export interface GateInput {
  title: string;
  bodyMd: string;
  sources: GateSource[];
  researchConfidence: number | null;
  riskClass: RiskClass;
  /** last_checked_at of the offers the article links to. */
  offerCheckedAt: Array<string | null>;
  /** A staff member (not the autonomous pipeline) asked for publication. */
  requestedByHuman: boolean;
  /** Only true in local development (ALLOW_MOCK_PUBLISH env var). */
  allowMockEvidence: boolean;
  now: Date;
}

export interface CheckResult {
  key: string;
  passed: boolean;
  severity: Severity;
  message: string;
}

export interface GateResult {
  passed: boolean;
  checks: CheckResult[];
}

/** Rules that stay on, at "block" severity, whatever the database says. */
export const MANDATORY_RULES = new Set([
  "disclosure_present",
  "sources_verified",
  "no_mock_evidence",
  "restricted_category",
  "https_links_only",
]);

export const DEFAULT_RULES: PolicyRule[] = [
  { key: "disclosure_present", severity: "block", enabled: true, config: { phrases: ["affiliate", "commission"] } },
  { key: "min_independent_sources", severity: "block", enabled: true, config: { min: 2 } },
  { key: "sources_verified", severity: "block", enabled: true, config: {} },
  { key: "research_confidence", severity: "block", enabled: true, config: { min: 0.5, regulated_min: 0.8 } },
  { key: "no_mock_evidence", severity: "block", enabled: true, config: {} },
  { key: "restricted_category", severity: "block", enabled: true, config: {} },
  {
    key: "banned_phrases",
    severity: "block",
    enabled: true,
    config: { phrases: ["guaranteed", "risk-free", "100% safe", "miracle", "cures", "clinically proven"] },
  },
  { key: "word_count", severity: "block", enabled: true, config: { min: 250, max: 4000 } },
  { key: "no_placeholders", severity: "block", enabled: true, config: { phrases: ["lorem ipsum", "todo", "[insert", "tbd", "{{"] } },
  { key: "https_links_only", severity: "block", enabled: true, config: {} },
  { key: "price_freshness", severity: "warn", enabled: true, config: { max_age_days: 7 } },
  { key: "title_length", severity: "warn", enabled: true, config: { max: 70 } },
];

/** Database rules override defaults; mandatory rules cannot be weakened. */
export function mergeRules(dbRules: PolicyRule[]): PolicyRule[] {
  const byKey = new Map(DEFAULT_RULES.map((r) => [r.key, r]));
  for (const r of dbRules) byKey.set(r.key, { ...byKey.get(r.key), ...r, config: { ...byKey.get(r.key)?.config, ...r.config } });
  return [...byKey.values()].map((r) =>
    MANDATORY_RULES.has(r.key) ? { ...r, enabled: true, severity: "block" as const } : r,
  );
}

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function phraseMatcher(phrase: string): RegExp {
  const p = escapeRegExp(phrase.toLowerCase());
  // Word boundaries for plain words so "todo" does not match "today".
  return /^[a-z0-9 -]+$/.test(phrase.toLowerCase()) ? new RegExp(`\\b${p}\\b`, "i") : new RegExp(p, "i");
}

export function countWords(markdown: string): number {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)]\([^)]*\)/g, "$1")
    .replace(/[#>*_`|~-]/g, " ");
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export function extractLinks(markdown: string): string[] {
  const links = new Set<string>();
  for (const m of markdown.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) if (m[1]) links.add(m[1]);
  for (const m of markdown.matchAll(/<((?:https?|ftp):\/\/[^>\s]+)>/g)) if (m[1]) links.add(m[1]);
  for (const m of markdown.matchAll(/(?<![(<"])\b((?:https?|ftp):\/\/[^\s)<>"]+)/g)) if (m[1]) links.add(m[1]);
  return [...links];
}

type CheckFn = (input: GateInput, config: Record<string, unknown>) => { passed: boolean; message: string };

const CHECKS: Record<string, CheckFn> = {
  disclosure_present: (i, c) => {
    const phrases = strings(c.phrases);
    const found = phrases.some((p) => phraseMatcher(p).test(i.bodyMd));
    return { passed: found, message: found ? "Affiliate disclosure present." : "Article must disclose affiliate links." };
  },
  min_independent_sources: (i, c) => {
    const min = num(c.min, 2);
    const n = distinctDomains(i.sources.map((s) => s.url));
    return { passed: n >= min, message: `${n} independent source domain(s); ${min} required.` };
  },
  sources_verified: (i) => {
    const bad = i.sources.filter((s) => s.evidenceStatus !== "supported");
    if (i.sources.length === 0) return { passed: false, message: "Article cites no sources." };
    return {
      passed: bad.length === 0,
      message: bad.length ? `${bad.length} cited source(s) are not verified evidence.` : "All sources are verified evidence.",
    };
  },
  research_confidence: (i, c) => {
    const min = i.riskClass === "regulated" ? num(c.regulated_min, 0.8) : num(c.min, 0.5);
    if (i.researchConfidence == null) return { passed: false, message: "No research report confidence available." };
    return {
      passed: i.researchConfidence >= min,
      message: `Research confidence ${i.researchConfidence.toFixed(2)}; minimum ${min}.`,
    };
  },
  no_mock_evidence: (i) => {
    const mock = i.sources.some((s) => s.provider === "mock");
    if (mock && i.allowMockEvidence) return { passed: true, message: "Mock evidence allowed (local development only)." };
    return { passed: !mock, message: mock ? "Mock evidence can never be published." : "No mock evidence." };
  },
  restricted_category: (i) => {
    if (i.riskClass !== "restricted") return { passed: true, message: "Category is not restricted." };
    return i.requestedByHuman
      ? { passed: true, message: "Restricted category: publication requested by a staff member." }
      : { passed: false, message: "Restricted category: never auto-published; a staff member must request it." };
  },
  banned_phrases: (i, c) => {
    const text = `${i.title}\n${i.bodyMd}`;
    const hits = strings(c.phrases).filter((p) => phraseMatcher(p).test(text));
    return { passed: hits.length === 0, message: hits.length ? `Banned phrases: ${hits.join(", ")}.` : "No banned phrases." };
  },
  word_count: (i, c) => {
    const n = countWords(i.bodyMd);
    const min = num(c.min, 250);
    const max = num(c.max, 4000);
    return { passed: n >= min && n <= max, message: `${n} words; allowed ${min}-${max}.` };
  },
  no_placeholders: (i, c) => {
    const text = `${i.title}\n${i.bodyMd}`;
    const hits = strings(c.phrases).filter((p) => phraseMatcher(p).test(text));
    return { passed: hits.length === 0, message: hits.length ? `Placeholder text: ${hits.join(", ")}.` : "No placeholders." };
  },
  https_links_only: (i) => {
    const bad = [...extractLinks(i.bodyMd), ...i.sources.map((s) => s.url)].filter((u) => !u.startsWith("https://") && !(u.startsWith("/") && !u.startsWith("//")));
    return { passed: bad.length === 0, message: bad.length ? `Non-https links: ${bad.slice(0, 3).join(", ")}.` : "All links use https." };
  },
  price_freshness: (i, c) => {
    if (!/£\s?\d/.test(i.bodyMd)) return { passed: true, message: "No prices mentioned." };
    const maxAgeMs = num(c.max_age_days, 7) * 86_400_000;
    const stale = i.offerCheckedAt.length === 0 ||
      i.offerCheckedAt.some((t) => !t || i.now.getTime() - new Date(t).getTime() > maxAgeMs);
    return { passed: !stale, message: stale ? "Prices are mentioned but offers were not checked recently." : "Prices are fresh." };
  },
  title_length: (i, c) => {
    const max = num(c.max, 70);
    return { passed: i.title.length <= max, message: `Title is ${i.title.length} characters; recommended maximum ${max}.` };
  },
};

export function runQualityGate(input: GateInput, dbRules: PolicyRule[] = []): GateResult {
  const checks: CheckResult[] = [];
  for (const rule of mergeRules(dbRules)) {
    if (!rule.enabled) continue;
    const fn = CHECKS[rule.key];
    if (!fn) continue;
    const { passed, message } = fn(input, rule.config);
    checks.push({ key: rule.key, passed, severity: rule.severity, message });
  }
  return { passed: checks.every((c) => c.passed || c.severity === "warn"), checks };
}
