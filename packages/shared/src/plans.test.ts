import { describe, expect, it } from "vitest";
import { PLANS } from "./plans.ts";

describe("PLANS", () => {
  it("matches the agreed prices", () => {
    const price = Object.fromEntries(PLANS.map((p) => [p.tier, p.monthlyGbp]));
    expect(price).toEqual({ free: 0, pro: 19.99, business: 49.99 });
  });

  it("prices yearly plans at ten months", () => {
    for (const p of PLANS) expect(p.yearlyGbp).toBeCloseTo(p.monthlyGbp * 10, 2);
  });

  it("uses the server-side plan keys", () => {
    const keys = PLANS.flatMap((p) => (p.planKeys ? Object.values(p.planKeys) : []));
    expect(keys.sort()).toEqual(["business_monthly", "business_yearly", "pro_monthly", "pro_yearly"]);
  });
});
