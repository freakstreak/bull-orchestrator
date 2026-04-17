/**
 * Fixed-delay backoff: sleep `delay` ms between every retry.
 */
export interface FixedBackoff {
  type: "fixed";
  delay: number;
}

/**
 * Exponential backoff: the Nth retry waits `delay * 2^(N-1)` ms, optionally
 * capped at `max` ms.
 */
export interface ExponentialBackoff {
  type: "exponential";
  delay: number;
  max?: number;
}

/**
 * User-supplied backoff function; receives the number of attempts already
 * made and the error from the last failure, returns the delay in ms.
 */
export interface CustomBackoff {
  type: "custom";
  compute: (attemptsMade: number, err?: Error) => number;
}

export type BackoffStrategy = FixedBackoff | ExponentialBackoff | CustomBackoff;

export interface RetryPolicy {
  /**
   * Total number of attempts (including the first one). `attempts: 3` means
   * one initial run and up to two retries.
   */
  attempts: number;
  backoff?: BackoffStrategy;
}
