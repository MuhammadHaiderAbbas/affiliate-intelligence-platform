import { describe, expect, it } from "vitest";
import { countWords, extractLinks, MANDATORY_RULES, mergeRules, runQualityGate, type GateInput, type PolicyRule } from "../../supabase/functions/_shared/core/quality-gate.ts";
import { DISCLOSURE_LINE, ensureDisclosure } from "../../supabase/functions/_shared/core/disclosure.ts";

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

function input(overrides: Partial<GateInput> = {}): GateInput {
  return {
    title: "Acme ErgoChair Pro review",
    bodyMd: `${DISCLOSURE_LINE}\n\n${words(300)}\n\nSee [the spec sheet](https://specs.example.com/acme).`,
    sources: [
      { url: "https://specs.acme-reviews.co.uk/chair", evidenceStatus: "supported", provider: "tavily" },
      { url: "https://www.chairlab.com/acme", evidenceStatus: "supported", provider: "tavily" },
    ],
    researchConfidence: 0.9,
    riskClass: "standard",
    offerCheckedAt: [],
    requestedByHuman: false,
    allowMockEvidence: false,
    now: new Date("2026-12-10T12:00:00Z"),
    ...overrides,
  };
}

const failed = (i: GateInput, rules: PolicyRule[] = []) =>
  runQualityGate(i, rules).checks.filter((c) => !c.passed && c.severity === "block").map((c) => c.key);

describe("quality gate", () => {
  it("passes a well-formed, evidenced article", () => {
    const result = runQualityGate(input());
    expect(failed(input())).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("requires an affiliate disclosure", () => {
    expect(failed(input({ bodyMd: words(300) }))).toContain("disclosure_present");
  });

  it("refuses unverified or missing sources", () => {
    expect(failed(input({ sources: [] }))).toContain("sources_verified");
    const sources = [...input().sources, { url: "https://blog.example.net/x", evidenceStatus: "unsupported", provider: "tavily" }];
    expect(failed(input({ sources }))).toContain("sources_verified");
  });

  it("counts independent domains, not URLs", () => {
    const sources = [
      { url: "https://a.chairlab.com/1", evidenceStatus: "supported", provider: "brave" },
      { url: "https://b.chairlab.com/2", evidenceStatus: "supported", provider: "brave" },
    ];
    expect(failed(input({ sources }))).toContain("min_independent_sources");
  });

  it("never publishes mock evidence unless explicitly allowed for local development", () => {
    const sources = input().sources.map((s) => ({ ...s, provider: "mock" }));
    expect(failed(input({ sources }))).toContain("no_mock_evidence");
    expect(failed(input({ sources, allowMockEvidence: true }))).not.toContain("no_mock_evidence");
  });

  it("applies a stricter confidence threshold to regulated categories", () => {
    expect(failed(input({ researchConfidence: 0.7 }))).not.toContain("research_confidence");
    expect(failed(input({ researchConfidence: 0.7, riskClass: "regulated" }))).toContain("research_confidence");
    expect(failed(input({ researchConfidence: null }))).toContain("research_confidence");
  });

  it("never auto-publishes restricted categories", () => {
    expect(failed(input({ riskClass: "restricted" }))).toContain("restricted_category");
    expect(failed(input({ riskClass: "restricted", requestedByHuman: true }))).not.toContain("restricted_category");
  });

  it("blocks banned phrases and placeholders, matching whole phrases case-insensitively", () => {
    expect(failed(input({ title: "Guaranteed results: Acme review" }))).toContain("banned_phrases");
    expect(failed(input({ bodyMd: `${DISCLOSURE_LINE}\n\n${words(300)} Lorem ipsum.` }))).toContain("no_placeholders");
    // "todo" must not match inside another word.
    expect(failed(input({ bodyMd: `${DISCLOSURE_LINE}\n\n${words(300)} mastodon` }))).not.toContain("no_placeholders");
  });

  it("enforces article length", () => {
    expect(failed(input({ bodyMd: `${DISCLOSURE_LINE}\n\n${words(50)}` }))).toContain("word_count");
  });

  it("allows only https and site-relative links", () => {
    const body = (link: string) => `${DISCLOSURE_LINE}\n\n${words(300)} [x](${link})`;
    expect(failed(input({ bodyMd: body("http://shop.example.com") }))).toContain("https_links_only");
    expect(failed(input({ bodyMd: body("//evil.example.com/x") }))).toContain("https_links_only");
    expect(failed(input({ bodyMd: body("javascript:alert(1)") }))).toContain("https_links_only");
    expect(failed(input({ bodyMd: body("/methodology/") }))).not.toContain("https_links_only");
  });

  it("warns, without blocking, about stale prices", () => {
    const body = `${DISCLOSURE_LINE}\n\n${words(300)} It costs £199.`;
    const result = runQualityGate(input({ bodyMd: body, offerCheckedAt: ["2026-11-01T00:00:00Z"] }));
    const check = result.checks.find((c) => c.key === "price_freshness");
    expect(check).toMatchObject({ passed: false, severity: "warn" });
    expect(result.passed).toBe(true);
  });

  it("keeps mandatory rules on at block severity whatever the database says", () => {
    const weakened: PolicyRule[] = [...MANDATORY_RULES].map((key) => ({ key, severity: "warn", enabled: false, config: {} }));
    const merged = mergeRules(weakened);
    for (const key of MANDATORY_RULES) expect(merged.find((r) => r.key === key)).toMatchObject({ enabled: true, severity: "block" });
    expect(failed(input({ bodyMd: words(300) }), weakened)).toContain("disclosure_present");
  });

  it("lets the database relax optional rules", () => {
    const rules: PolicyRule[] = [{ key: "word_count", severity: "block", enabled: true, config: { min: 10, max: 4000 } }];
    expect(failed(input({ bodyMd: `${DISCLOSURE_LINE}\n\n${words(50)}` }), rules)).not.toContain("word_count");
  });
});

describe("markdown helpers", () => {
  it("counts words without markup", () => {
    expect(countWords("# Title\n\nSome **bold** text with a [link](https://x.example.com).")).toBe(7);
  });

  it("extracts inline, autolink and bare links", () => {
    const links = extractLinks("[a](https://a.example.com) <https://b.example.com> and https://c.example.com/x.");
    expect(links).toEqual(expect.arrayContaining(["https://a.example.com", "https://b.example.com", "https://c.example.com/x."]));
  });

  it("puts the disclosure first exactly once", () => {
    const once = ensureDisclosure("Body text");
    expect(once.startsWith(DISCLOSURE_LINE)).toBe(true);
    expect(ensureDisclosure(once)).toBe(once);
  });
});
