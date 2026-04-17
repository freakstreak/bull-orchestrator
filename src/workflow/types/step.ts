import type { JobsOptions } from "bullmq";
import type { RollbackHandler, StepContext, StepHandler } from "./context";
import type { RetryPolicy } from "./retry";

/**
 * Resolver function consulted at runtime to decide where to transition next,
 * based on the result of the step that just ran.
 */
export type TransitionResolver = (
  result: unknown,
  ctx: StepContext,
) => string | null | undefined;

/** A static next-step reference, a fan-out list, or a dynamic resolver. */
export type Transition = string | string[] | TransitionResolver;

export interface StepDefinition {
  name: string;
  /** Every named step is bound to exactly one BullMQ queue. */
  queue: string;
  handler: StepHandler;
  /** Compensation handler invoked if a later step fails and rollback runs. */
  rollback?: RollbackHandler;
  onSuccess?: Transition;
  onFailure?: Transition;
  retry?: RetryPolicy;
  /** Escape hatch: raw BullMQ job options merged in after our defaults. */
  jobOptions?: JobsOptions;
}
