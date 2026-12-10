export interface BackoffOptions {
  baseSeconds: number;
  maxSeconds: number;
  /** Fraction of the delay to randomise, e.g. 0.2 = ±20%. */
  jitter: number;
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseSeconds: 30, maxSeconds: 3600, jitter: 0.2 };

/**
 * Delay before the next attempt, using exponential backoff with jitter.
 * `attempt` is the number of attempts already made (1 after the first failure).
 */
export function retryDelaySeconds(
  attempt: number,
  options: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random,
): number {
  const n = Math.max(1, Math.floor(attempt));
  const raw = Math.min(options.maxSeconds, options.baseSeconds * 2 ** (n - 1));
  const spread = raw * options.jitter;
  const delayed = raw - spread + random() * spread * 2;
  return Math.max(1, Math.min(options.maxSeconds, Math.round(delayed)));
}
