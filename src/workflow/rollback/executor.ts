import { logger } from "../../logger";
import { WorkflowStateStore } from "../state";
import type {
  RollbackContext,
  RollbackRecord,
  WorkflowDefinition,
  WorkflowRunState,
  WorkflowRunStatus,
} from "../types";

export interface RollbackTrigger {
  failedStep: string;
  error: Error;
}

/**
 * Executes compensation handlers for every successfully-completed step in
 * reverse order. A rollback handler that throws is recorded as failed but
 * does NOT stop the rollback chain – every remaining handler is still given
 * a chance to run, which matches Saga-pattern expectations (best-effort
 * unwind).
 *
 * Final run status:
 *   - `rolled_back`       every rollback handler succeeded (or was absent)
 *   - `rollback_failed`   at least one rollback handler threw
 */
export class RollbackExecutor {
  constructor(private readonly state: WorkflowStateStore) {}

  async execute(
    run: WorkflowRunState,
    workflow: WorkflowDefinition,
    trigger: RollbackTrigger,
  ): Promise<WorkflowRunState> {
    const reverseOrder = [...run.completedSteps].reverse();
    const rollbacks: Record<string, RollbackRecord> = { ...run.rollbacks };

    for (const stepName of reverseOrder) {
      const step = workflow.steps[stepName];
      if (!step || typeof step.rollback !== "function") continue;

      const ctx: RollbackContext = {
        runId: run.runId,
        workflow: run.workflow,
        step: stepName,
        input: run.input,
        previous: undefined,
        results: run.results,
        attempt: 1,
        originalResult: run.results[stepName],
        error: trigger.error,
        failedStep: trigger.failedStep,
      };

      try {
        await step.rollback(ctx);
        rollbacks[stepName] = { status: "succeeded" };
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        rollbacks[stepName] = { status: "failed", error: e.message };
        logger.error(
          `[rollback] step "${stepName}" of run "${run.runId}" rollback failed:`,
          e.message,
        );
      }
    }

    const anyFailed = Object.values(rollbacks).some(
      (r) => r.status === "failed",
    );
    const finalStatus: WorkflowRunStatus = anyFailed
      ? "rollback_failed"
      : "rolled_back";

    return this.state.update(run.runId, (s) => {
      s.rollbacks = rollbacks;
      s.status = finalStatus;
      s.currentStep = null;
      s.error = { step: trigger.failedStep, message: trigger.error.message };
    });
  }
}
