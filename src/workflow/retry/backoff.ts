import type { BackoffStrategy } from "../types";

/**
 * Compute the backoff delay (ms) for the next retry, given the strategy
 * and the number of attempts already made (including the one that failed).
 *
 * Semantics per strategy type:
 *
 *   fixed       -> `delay`
 *   exponential -> `delay * 2^(attemptsMade - 1)`, optionally capped at `max`
 *   custom      -> `compute(attemptsMade, err)`
 */
export function computeBackoffDelay(
  strategy: BackoffStrategy,
  attemptsMade: number,
  err?: Error,
): number {
  switch (strategy.type) {
    case "fixed":
      return Math.max(0, strategy.delay);
    case "exponential": {
      const exp = Math.max(0, attemptsMade - 1);
      const base = strategy.delay * Math.pow(2, exp);
      return strategy.max !== undefined ? Math.min(base, strategy.max) : base;
    }
    case "custom":
      return Math.max(0, strategy.compute(attemptsMade, err));
  }
}
