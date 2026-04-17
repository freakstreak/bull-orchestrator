/** Payload placed on every BullMQ step-execution job created by the orchestrator. */
export interface StepJobData {
  runId: string;
  workflow: string;
  step: string;
  input: unknown;
  previous: unknown;
}

/** Payload placed on scheduler-trigger jobs (cron / interval). */
export interface ScheduleTriggerJobData {
  workflow: string;
  input: unknown;
}
