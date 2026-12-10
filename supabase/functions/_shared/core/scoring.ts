import type { RiskClass } from "./types.ts";

export const SCORING_MODEL_VERSION = "opportunity-v1";

export interface ScoreInputs {
  /** Average strength (0..1) of demand signals for the product or its category. */
  demandStrength: number;
  /** Number of demand signals observed. */
  demandSignals: number;
  /** Best approved commission, as a percentage of price (e.g. 4.5). */
  commissionPercent: number | null;
  /** Best approved flat commission in GBP, if the programme pays per sale. */
  flatCommissionGbp: number | null;
  /** Typical selling price in GBP. */
  priceGbp: number | null;
  /** Share of claims supported by evidence (0..1). */
  researchConfidence: number;
  verified: boolean;
  /** Distinct source domains with supporting evidence. */
  independentSources: number;
  /** 0..1, how crowded the topic is (share of results from large publishers). */
  competition: number;
  riskClass: RiskClass;
}

export interface ScoreResult {
  score: number;
  components: Record<string, number>;
  reasons: string[];
}

const WEIGHTS = {
  demand: 0.3,
  commission: 0.25,
  confidence: 0.2,
  evidence: 0.1,
  competition: 0.15,
} as const;

const RISK_MULTIPLIER: Record<RiskClass, number> = {
  standard: 1,
  sensitive: 0.9,
  regulated: 0.75,
  restricted: 0,
};

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Expected commission per sale in GBP, or null when unknown. */
export function expectedCommissionGbp(i: Pick<ScoreInputs, "commissionPercent" | "flatCommissionGbp" | "priceGbp">) {
  const candidates: number[] = [];
  if (i.flatCommissionGbp != null) candidates.push(i.flatCommissionGbp);
  if (i.commissionPercent != null && i.priceGbp != null) candidates.push((i.priceGbp * i.commissionPercent) / 100);
  return candidates.length ? Math.max(...candidates) : null;
}

/**
 * Deterministic opportunity score (0..100). The same inputs always give the
 * same score, so rankings are explainable and testable.
 */
export function scoreOpportunity(i: ScoreInputs): ScoreResult {
  const reasons: string[] = [];

  // Demand: strength, discounted when we have very few observations.
  const confidenceInDemand = Math.min(1, i.demandSignals / 3);
  const demand = clamp01(i.demandStrength) * (0.5 + 0.5 * confidenceInDemand);

  // Commission: £50 per sale or more counts as full marks (log scale).
  const perSale = expectedCommissionGbp(i);
  let commission: number;
  if (perSale == null) {
    commission = 0.3;
    reasons.push("No approved affiliate programme yet: commission scored as unknown.");
  } else {
    commission = clamp01(Math.log10(1 + perSale) / Math.log10(51));
  }

  const confidence = clamp01(i.researchConfidence);
  const evidence = clamp01(i.independentSources / 4);
  const openness = 1 - clamp01(i.competition);

  let raw =
    WEIGHTS.demand * demand +
    WEIGHTS.commission * commission +
    WEIGHTS.confidence * confidence +
    WEIGHTS.evidence * evidence +
    WEIGHTS.competition * openness;

  if (!i.verified) {
    raw *= 0.5;
    reasons.push("Product identity not verified: score halved.");
  }
  const risk = RISK_MULTIPLIER[i.riskClass];
  if (risk < 1) reasons.push(`Category risk class "${i.riskClass}" multiplies the score by ${risk}.`);
  raw *= risk;

  return {
    score: round2(clamp01(raw) * 100),
    components: {
      demand: round2(demand),
      commission: round2(commission),
      commission_per_sale_gbp: perSale == null ? -1 : round2(perSale),
      confidence: round2(confidence),
      evidence: round2(evidence),
      openness: round2(openness),
      risk_multiplier: risk,
      verified: i.verified ? 1 : 0,
    },
    reasons,
  };
}
