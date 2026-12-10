import { describe, expect, it } from "vitest";
import { offerStats, sortedOffers } from "./shop.ts";
import type { Offer } from "./types.ts";

const now = new Date("2026-12-10T12:00:00Z");
const offer = (id: string, price: number | null, checked: string | null, availability = "in_stock"): Offer => ({
  id, merchantName: id, price, currency: "GBP", availability, lastCheckedAt: checked, linkSlug: null, url: `https://${id}.example.com`,
});

describe("offer stats", () => {
  it("finds the cheapest fresh price and the saving across retailers", () => {
    const s = offerStats({ offers: [offer("a", 249, "2026-12-09"), offer("b", 279.5, "2026-12-08"), offer("c", 199, "2026-11-01")] }, now);
    expect(s.best?.id).toBe("a");
    expect([s.lowest, s.highest, s.retailers, s.saving]).toEqual([249, 279.5, 2, 30.5]);
  });

  it("never treats stale or missing prices as current", () => {
    const s = offerStats({ offers: [offer("a", 99, "2026-11-01"), offer("b", null, "2026-12-09")] }, now);
    expect(s.best).toBeNull();
    expect(s.saving).toBe(0);
  });

  it("lists fresh offers cheapest first", () => {
    const list = sortedOffers([offer("stale", 10, "2026-01-01"), offer("dear", 50, "2026-12-09"), offer("cheap", 40, "2026-12-09")], now);
    expect(list.map((o) => o.id)).toEqual(["cheap", "dear", "stale"]);
  });
});
