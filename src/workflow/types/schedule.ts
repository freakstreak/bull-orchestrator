/**
 * Specification for a recurring workflow trigger. Exactly one of `cron`
 * or `every` must be provided.
 */
export interface ScheduleSpec {
  /** Stable identifier for the schedule; used for upsert + removal. */
  scheduleId: string;
  /** Workflow to invoke on each trigger. Must be registered with the orchestrator. */
  workflow: string;
  /** Standard 5- or 6-field cron expression. */
  cron?: string;
  /** Fixed interval between triggers, in milliseconds. */
  every?: number;
  /** IANA timezone (e.g. "UTC", "America/New_York") for cron evaluation. */
  tz?: string;
  /** Maximum number of times the schedule should fire (omit for unlimited). */
  limit?: number;
  /** Input handed to `Orchestrator.start()` on each trigger. */
  input?: unknown;
}
