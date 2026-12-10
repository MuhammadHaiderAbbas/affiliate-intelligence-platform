// Shared types for the agent engine. Pure TypeScript: runs in Deno (Edge
// Functions) and Node (Vitest) alike, so nothing here may import Deno APIs.

export type AgentKey =
  | "supervisor"
  | "discovery"
  | "trend"
  | "research"
  | "verification"
  | "financial"
  | "editorial"
  | "quality"
  | "publishing"
  | "monitoring";

/** Tasks that call an AI model. Deterministic steps (scoring, publishing) do not. */
export type AiTask =
  | "discovery.extract_candidates"
  | "trend.extract_keywords"
  | "verification.verify_claims"
  | "editorial.write_review"
  | "quality.review_article";

export type RiskClass = "standard" | "sensitive" | "regulated" | "restricted";

export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
  rank: number;
}

export interface AiRequest {
  task: AiTask;
  system: string;
  prompt: string;
  maxTokens?: number;
  /** Structured copy of the inputs. Only the mock provider reads it. */
  context?: unknown;
}

export interface AiResult {
  text: string;
  provider: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
}

/** An error that retrying will not fix (bad input, refused request, policy). */
export class PermanentError extends Error {
  override name = "PermanentError";
}
