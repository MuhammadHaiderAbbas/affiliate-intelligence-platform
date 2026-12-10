// Price comparison for the storefront. Only offers checked in the last
// seven days count: older prices are never shown as current.
import { daysSince } from "./format.ts";
import type { Offer, Product } from "./types.ts";

export const PRICE_MAX_AGE_DAYS = 7;

export const isFreshOffer = (o: Offer, now = new Date()) =>
  o.price != null && (daysSince(o.lastCheckedAt, now) ?? Infinity) <= PRICE_MAX_AGE_DAYS;

export interface OfferStats {
  /** Cheapest fresh offer, if any. */
  best: Offer | null;
  lowest: number | null;
  highest: number | null;
  /** Retailers with a fresh price. */
  retailers: number;
  /** Difference between the dearest and cheapest fresh price (0 if one retailer). */
  saving: number;
  inStock: boolean;
}

export function offerStats(product: Pick<Product, "offers">, now = new Date()): OfferStats {
  const fresh = product.offers.filter((o) => isFreshOffer(o, now)).sort((a, b) => a.price! - b.price!);
  const best = fresh[0] ?? null;
  const lowest = best?.price ?? null;
  const highest = fresh.length ? fresh[fresh.length - 1]!.price! : null;
  return {
    best,
    lowest,
    highest,
    retailers: fresh.length,
    saving: lowest != null && highest != null ? Math.round((highest - lowest) * 100) / 100 : 0,
    inStock: product.offers.some((o) => o.availability === "in_stock"),
  };
}

/** Offers sorted for display: fresh prices cheapest first, then the rest. */
export function sortedOffers(offers: Offer[], now = new Date()): Offer[] {
  return [...offers].sort((a, b) => {
    const fa = isFreshOffer(a, now), fb = isFreshOffer(b, now);
    if (fa !== fb) return fa ? -1 : 1;
    return (a.price ?? Infinity) - (b.price ?? Infinity);
  });
}
