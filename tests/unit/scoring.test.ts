import { describe, expect, it } from "vitest";
import { expectedCommissionGbp, scoreOpportunity, type ScoreInputs } from "../../supabase/functions/_shared/core/scoring.ts";

const base: ScoreInputs = {
  demandStrength: 0.7,
  demandSignals: 4,
  commissionPercent: 5,
  flatCommissionGbp: null,
  priceGbp: 300,
  researchConfidence: 0.9,
  verified: true,
  independentSources: 3,
  competition: 0.4,
  riskClass: "standard",
};

describe("opportunity scoring", () => {
  it("is deterministic and within 0..100", () => {
    const a = scoreOpportunity(base);
    expect(scoreOpportunity(base)).toEqual(a);
    expect(a.score).toBeGreaterThan(0);
    expect(a.score).toBeLessThanOrEqual(100);
  });

  it("halves the score of unverified products", () => {
    const verified = scoreOpportunity(base).score;
    const unverified = scoreOpportunity({ ...base, verified: false });
    expect(unverified.score).toBeCloseTo(verified / 2, 1);
    expect(unverified.reasons.join(" ")).toMatch(/not verified/);
  });

  it("scores restricted categories at zero and discounts regulated ones", () => {
    expect(scoreOpportunity({ ...base, riskClass: "restricted" }).score).toBe(0);
    expect(scoreOpportunity({ ...base, riskClass: "regulated" }).score).toBeLessThan(scoreOpportunity(base).score);
  });

  it("rewards demand, commission and evidence, and penalises competition", () => {
    const s = scoreOpportunity(base).score;
    expect(scoreOpportunity({ ...base, demandStrength: 0.2 }).score).toBeLessThan(s);
    expect(scoreOpportunity({ ...base, commissionPercent: 1 }).score).toBeLessThan(s);
    expect(scoreOpportunity({ ...base, independentSources: 1 }).score).toBeLessThan(s);
    expect(scoreOpportunity({ ...base, competition: 0.9 }).score).toBeLessThan(s);
  });

  it("treats missing commission as unknown, not zero", () => {
    const r = scoreOpportunity({ ...base, commissionPercent: null });
    expect(r.components.commission).toBe(0.3);
    expect(r.components.commission_per_sale_gbp).toBe(-1);
  });

  it("ignores non-finite inputs", () => {
    expect(scoreOpportunity({ ...base, demandStrength: Number.NaN, competition: Number.POSITIVE_INFINITY }).score).toBeGreaterThanOrEqual(0);
  });

  it("picks the better of percentage and flat commission", () => {
    expect(expectedCommissionGbp({ commissionPercent: 5, flatCommissionGbp: 10, priceGbp: 300 })).toBe(15);
    expect(expectedCommissionGbp({ commissionPercent: 5, flatCommissionGbp: 20, priceGbp: 300 })).toBe(20);
    expect(expectedCommissionGbp({ commissionPercent: 5, flatCommissionGbp: null, priceGbp: null })).toBeNull();
  });
});
