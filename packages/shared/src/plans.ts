// Display catalogue for the pricing page. Stripe Price IDs live only in
// server-side configuration; the browser only ever sends a plan key.

export type Tier = "free" | "pro" | "business";
export type BillingInterval = "monthly" | "yearly";
export type PlanKey = "pro_monthly" | "pro_yearly" | "business_monthly" | "business_yearly";

export interface PlanDisplay {
  tier: Tier;
  name: string;
  description: string;
  monthlyGbp: number;
  /** Yearly price: two months free. */
  yearlyGbp: number;
  planKeys: Record<BillingInterval, PlanKey> | null;
  features: string[];
  highlighted?: boolean;
}

export const PLANS: PlanDisplay[] = [
  {
    tier: "free",
    name: "Free",
    description: "Every published review, comparison and guide.",
    monthlyGbp: 0,
    yearlyGbp: 0,
    planKeys: null,
    features: [
      "All published reviews, comparisons and guides",
      "Evidence and sources for every claim",
      "Our full methodology and affiliate disclosure",
    ],
  },
  {
    tier: "pro",
    name: "Professional",
    description: "For people who research products for a living.",
    monthlyGbp: 19.99,
    yearlyGbp: 199.9,
    planKeys: { monthly: "pro_monthly", yearly: "pro_yearly" },
    features: [
      "Everything in Free",
      "Opportunity rankings: the top 25 products by evidence-weighted score",
      "Buy individual research reports",
    ],
    highlighted: true,
  },
  {
    tier: "business",
    name: "Business",
    description: "For teams that need the full research library.",
    monthlyGbp: 49.99,
    yearlyGbp: 499.9,
    planKeys: { monthly: "business_monthly", yearly: "business_yearly" },
    features: [
      "Everything in Professional",
      "Opportunity rankings: up to 100 products",
      "Every paid research report included",
    ],
  },
];

export function planByTier(tier: Tier): PlanDisplay {
  return PLANS.find((p) => p.tier === tier) ?? PLANS[0]!;
}

export function tierLabel(tier: string | null | undefined): string {
  return PLANS.find((p) => p.tier === tier)?.name ?? "Free";
}
