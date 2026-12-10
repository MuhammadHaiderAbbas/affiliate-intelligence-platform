import { describe, expect, it } from "vitest";
import { checkStripeKeyMode, isPlanKey, planKeyForPrice, resolvePlanPrice, tierForPlan } from "../../supabase/functions/_shared/core/plans.ts";
import { checkoutSummary, HANDLED_EVENT_TYPES, idOf, invoiceRow, paymentRow, subscriptionRow } from "../../supabase/functions/_shared/core/stripe-mapping.ts";
import { PLANS } from "../../packages/shared/src/plans.ts";

const env: Record<string, string> = {
  STRIPE_PRICE_PRO_MONTHLY: "price_pro_m",
  STRIPE_PRICE_BUSINESS_YEARLY: "price_bus_y",
  STRIPE_PRICE_PRO_YEARLY: "not-a-price",
};
const getEnv = (name: string) => env[name];

describe("plan allowlist", () => {
  it("maps plan keys to configured price IDs only", () => {
    expect(resolvePlanPrice("pro_monthly", getEnv)).toEqual({ ok: true, planKey: "pro_monthly", priceId: "price_pro_m" });
    expect(resolvePlanPrice("pro_yearly", getEnv).ok).toBe(false);
    expect(resolvePlanPrice("business_monthly", getEnv).ok).toBe(false);
    expect(resolvePlanPrice("price_pro_m", getEnv).ok).toBe(false);
    expect(resolvePlanPrice({ plan: "pro_monthly" }, getEnv).ok).toBe(false);
    expect(isPlanKey("enterprise")).toBe(false);
  });

  it("maps prices back to plans and tiers", () => {
    expect(planKeyForPrice("price_bus_y", getEnv)).toBe("business_yearly");
    expect(planKeyForPrice("price_unknown", getEnv)).toBeNull();
    expect(tierForPlan("business_yearly")).toBe("business");
    expect(tierForPlan("pro_monthly")).toBe("pro");
    expect(tierForPlan(null)).toBe("free");
  });

  it("refuses live keys unless explicitly allowed", () => {
    expect(checkStripeKeyMode("sk_test_123", false)).toBeNull();
    expect(checkStripeKeyMode("rk_test_123", false)).toBeNull();
    expect(checkStripeKeyMode("sk_live_123", false)).toMatch(/STRIPE_ALLOW_LIVE/);
    expect(checkStripeKeyMode("sk_live_123", true)).toBeNull();
    expect(checkStripeKeyMode("pk_test_123", false)).toMatch(/does not look like/);
    expect(checkStripeKeyMode(undefined, false)).toMatch(/not set/);
  });

  it("matches the public pricing in the specification", () => {
    expect(PLANS.map((p) => [p.tier, p.monthlyGbp])).toEqual([["free", 0], ["pro", 19.99], ["business", 49.99]]);
  });
});

describe("Stripe object mapping", () => {
  it("reads IDs from strings or expanded objects", () => {
    expect(idOf("cus_1")).toBe("cus_1");
    expect(idOf({ id: "cus_2" })).toBe("cus_2");
    expect(idOf(null)).toBeNull();
  });

  it("reads the period end from subscription items (new API) or the subscription (old API)", () => {
    const item = { price: { id: "price_pro_m" }, current_period_end: 1_800_000_000 };
    const now = subscriptionRow({ id: "sub_1", customer: "cus_1", status: "active", items: { data: [item] }, metadata: { user_id: "u1" } });
    expect(now).toMatchObject({ price_id: "price_pro_m", status: "active", user_id_hint: "u1", cancel_at_period_end: false });
    expect(now.current_period_end).toBe(new Date(1_800_000_000_000).toISOString());
    const old = subscriptionRow({ id: "sub_1", customer: { id: "cus_1" }, status: "past_due", current_period_end: 1_800_000_000, items: { data: [{ price: "price_x" }] } });
    expect(old.current_period_end).toBe(now.current_period_end);
    expect(() => subscriptionRow({ id: "sub_1" })).toThrow();
  });

  it("finds an invoice's subscription in either location", () => {
    expect(invoiceRow({ id: "in_1", parent: { subscription_details: { subscription: "sub_1" } } }).subscription_id).toBe("sub_1");
    expect(invoiceRow({ id: "in_1", subscription: "sub_2", amount_paid: 1999 })).toMatchObject({ subscription_id: "sub_2", amount_paid: 1999, currency: "gbp" });
  });

  it("classifies payments by metadata", () => {
    expect(paymentRow({ id: "pi_1", amount: 999, metadata: { kind: "report" } }).kind).toBe("report");
    expect(paymentRow({ id: "pi_1", metadata: { kind: "anything" } }).kind).toBe("other");
  });

  it("summarises checkout sessions without trusting the success page", () => {
    const s = checkoutSummary({ id: "cs_1", mode: "payment", client_reference_id: "u1", metadata: { kind: "report", research_report_id: "r1" }, amount_total: 999 });
    expect(s).toMatchObject({ userId: "u1", kind: "report", reportId: "r1", amountTotal: 999 });
    expect(HANDLED_EVENT_TYPES.has("checkout.session.completed")).toBe(true);
    expect(HANDLED_EVENT_TYPES.has("customer.created")).toBe(false);
  });
});
