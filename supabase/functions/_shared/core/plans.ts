// Server-side plan allowlist. The browser sends a plan key; the server maps it
// to a Stripe Price ID from environment configuration. Arbitrary prices are
// never accepted from the client.

export const PLAN_KEYS = ["pro_monthly", "pro_yearly", "business_monthly", "business_yearly"] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];
export type Tier = "free" | "pro" | "business";

export const PLAN_PRICE_ENV: Record<PlanKey, string> = {
  pro_monthly: "STRIPE_PRICE_PRO_MONTHLY",
  pro_yearly: "STRIPE_PRICE_PRO_YEARLY",
  business_monthly: "STRIPE_PRICE_BUSINESS_MONTHLY",
  business_yearly: "STRIPE_PRICE_BUSINESS_YEARLY",
};

type GetEnv = (name: string) => string | undefined;

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === "string" && (PLAN_KEYS as readonly string[]).includes(value);
}

export function resolvePlanPrice(
  plan: unknown,
  getEnv: GetEnv,
): { ok: true; planKey: PlanKey; priceId: string } | { ok: false; error: string } {
  if (!isPlanKey(plan)) return { ok: false, error: "Unknown plan." };
  const priceId = getEnv(PLAN_PRICE_ENV[plan])?.trim();
  if (!priceId || !priceId.startsWith("price_")) {
    return { ok: false, error: `Plan ${plan} is not configured (${PLAN_PRICE_ENV[plan]}).` };
  }
  return { ok: true, planKey: plan, priceId };
}

export function planKeyForPrice(priceId: string | null | undefined, getEnv: GetEnv): PlanKey | null {
  if (!priceId) return null;
  return PLAN_KEYS.find((k) => getEnv(PLAN_PRICE_ENV[k])?.trim() === priceId) ?? null;
}

export function tierForPlan(planKey: string | null | undefined): Tier {
  if (planKey?.startsWith("business")) return "business";
  if (planKey?.startsWith("pro")) return "pro";
  return "free";
}

/** Refuse live Stripe keys unless explicitly allowed (free/test setup by default). */
export function checkStripeKeyMode(secretKey: string | undefined, allowLive: boolean): string | null {
  if (!secretKey) return "STRIPE_SECRET_KEY is not set.";
  if (secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_")) return null;
  if ((secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_")) && allowLive) return null;
  if (secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_")) {
    return "Live Stripe keys are refused until STRIPE_ALLOW_LIVE=true is set deliberately.";
  }
  return "STRIPE_SECRET_KEY does not look like a Stripe secret key.";
}
