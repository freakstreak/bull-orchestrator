/**
 * Terminal and non-terminal states a workflow run can be in.
 *
 *  - `running`         the run is in flight
 *  - `completed`       every branch finished successfully
 *  - `failed`          a step failed and an `onFailure` branch handled it,
 *                      or no rollback handlers were defined
 *  - `rolled_back`     a step failed, no `onFailure` was set, and every
 *                      compensation handler succeeded
 *  - `rollback_failed` at least one compensation handler itself threw
 */
export type WorkflowRunStatus =
  | "running"
  | "completed"
  | "failed"
  | "rolled_back"
  | "rollback_failed";

export interface RollbackRecord {
  status: "succeeded" | "failed";
  error?: string;
}

export interface WorkflowRunState {
  runId: string;
  workflow: string;
  status: WorkflowRunStatus;
  input: unknown;
  currentStep: string | null;
  /** Step name -> handler return value. */
  results: Record<string, unknown>;
  /** Ordered list of successfully completed steps (used for reverse rollback). */
  completedSteps: string[];
  /** Per-step rollback outcome, populated during / after rollback. */
  rollbacks: Record<string, RollbackRecord>;
  error?: { step: string; message: string };
  createdAt: number;
  updatedAt: number;
}
