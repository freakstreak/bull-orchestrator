import type { JobsOptions } from "bullmq";
import type { RetryPolicy } from "../types";

/**
 * Convert a user-facing {@link RetryPolicy} into BullMQ `JobsOptions`. We
 * always emit `{ type: "custom" }` for backoff so a single strategy function
 * registered on the worker can handle fixed / exponential / custom uniformly,
 * and so we can honour an exponential `max` cap that BullMQ doesn't support
 * out-of-the-box.
 */
export function toBullMQJobOptions(policy: RetryPolicy | undefined): JobsOptions {
  if (!policy) return {};
  const opts: JobsOptions = { attempts: policy.attempts };
  if (policy.backoff) {
    opts.backoff = { type: "custom" };
  }
  return opts;
}

/**
 * Merge user-provided raw `jobOptions` on top of the retry-policy-derived ones.
 * Raw overrides take precedence (escape hatch).
 */
export function mergeJobOptions(
  policy: RetryPolicy | undefined,
  overrides: JobsOptions | undefined,
): JobsOptions {
  return { ...toBullMQJobOptions(policy), ...(overrides ?? {}) };
}
