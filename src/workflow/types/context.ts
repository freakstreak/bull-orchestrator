/**
 * Execution context passed to every step handler.
 *
 * Handlers are pure-ish functions: they receive the current run context
 * (input + already-produced results) and return a value that becomes the
 * `previous` on the next step and is persisted in the run state.
 */
export interface StepContext<TInput = unknown> {
  runId: string;
  workflow: string;
  step: string;
  /** The input supplied to `Orchestrator.start()` for this run. */
  input: TInput;
  /** Result of the immediately-preceding step (undefined for the entry step). */
  previous: unknown;
  /** Map of stepName -> result for every step already completed in this run. */
  results: Record<string, unknown>;
  /** 1-indexed attempt number BullMQ is currently executing. */
  attempt: number;
}

export type StepHandler<TInput = unknown, TResult = unknown> = (
  ctx: StepContext<TInput>,
) => Promise<TResult> | TResult;

/**
 * Context handed to a rollback/compensation handler when the workflow is
 * being unwound because a later step ultimately failed.
 */
export interface RollbackContext<TInput = unknown> extends StepContext<TInput> {
  /** The value this step originally produced. */
  originalResult: unknown;
  /** The error thrown by the step that triggered the rollback. */
  error: Error;
  /** Name of the step whose failure triggered the rollback. */
  failedStep: string;
}

export type RollbackHandler<TInput = unknown> = (
  ctx: RollbackContext<TInput>,
) => Promise<void> | void;
