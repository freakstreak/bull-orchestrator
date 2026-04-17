import { Queue, Worker } from "bullmq";
import type { RedisOptions } from "ioredis";
import { logger } from "../../logger";
import type { ScheduleSpec, ScheduleTriggerJobData } from "../types";
import { validateCronPattern } from "./cron";

export interface SchedulerOptions {
  connection: RedisOptions;
  /** BullMQ queue used internally for scheduler triggers. */
  queueName: string;
  /**
   * Invoked when a scheduled trigger fires. Typically bound to
   * `orchestrator.start(workflow, input)`.
   */
  onTrigger: (workflow: string, input: unknown) => Promise<unknown> | unknown;
}

/**
 * Wraps BullMQ's `JobScheduler` API with a workflow-aware interface.
 *
 * Internally a single dedicated queue ("trigger queue") receives scheduler
 * jobs. A single worker on that queue consumes each trigger and asks the
 * orchestrator to start a new run.
 *
 * Scheduler resources are lazily created on the first `schedule()` call so
 * users who never schedule anything pay no connection cost.
 */
export class Scheduler {
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(private readonly opts: SchedulerOptions) {}

  private ensureStarted(): Queue {
    if (this.queue) return this.queue;
    this.queue = new Queue(this.opts.queueName, {
      connection: this.opts.connection,
    });
    this.worker = new Worker(
      this.opts.queueName,
      async (job) => {
        const { workflow, input } = job.data as ScheduleTriggerJobData;
        await this.opts.onTrigger(workflow, input);
      },
      { connection: this.opts.connection },
    );
    this.worker.on("error", (err) =>
      logger.error("[scheduler] trigger-worker error:", err),
    );
    return this.queue;
  }

  /** Upsert a cron / interval schedule for the given workflow. */
  async schedule(spec: ScheduleSpec): Promise<void> {
    if (!spec.cron && spec.every === undefined) {
      throw new Error(`Schedule "${spec.scheduleId}" requires either "cron" or "every"`);
    }
    if (spec.cron && spec.every !== undefined) {
      throw new Error(`Schedule "${spec.scheduleId}" cannot set both "cron" and "every"`);
    }
    if (spec.cron) validateCronPattern(spec.cron);
    if (spec.every !== undefined && (spec.every <= 0 || !Number.isFinite(spec.every))) {
      throw new Error(`Schedule "${spec.scheduleId}" every must be a positive number of ms`);
    }

    const queue = this.ensureStarted();

    const template = spec.cron
      ? { pattern: spec.cron, tz: spec.tz, limit: spec.limit }
      : { every: spec.every!, limit: spec.limit };

    const triggerData: ScheduleTriggerJobData = {
      workflow: spec.workflow,
      input: spec.input ?? {},
    };

    await queue.upsertJobScheduler(spec.scheduleId, template, {
      name: `trigger:${spec.workflow}`,
      data: triggerData,
    });
  }

  /** Remove a schedule. Returns true if it was removed, false if absent. */
  async unschedule(scheduleId: string): Promise<boolean> {
    if (!this.queue) return false;
    return this.queue.removeJobScheduler(scheduleId);
  }

  /** List every active schedule on this scheduler's queue. */
  async listSchedules(): Promise<Array<{ key: string; name?: string; pattern?: string }>> {
    if (!this.queue) return [];
    const raw = await this.queue.getJobSchedulers();
    return raw.map((j) => ({ key: j.key, name: j.name, pattern: j.pattern ?? undefined }));
  }

  async close(): Promise<void> {
    if (this.worker) await this.worker.close();
    if (this.queue) await this.queue.close();
    this.worker = null;
    this.queue = null;
  }
}
