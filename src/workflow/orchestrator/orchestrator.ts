import { Job, Queue, Worker, WorkerOptions } from "bullmq";
import { randomUUID } from "crypto";
import type { RedisOptions } from "ioredis";
import { logger } from "../../logger";
import { computeBackoffDelay, mergeJobOptions } from "../retry";
import { RollbackExecutor } from "../rollback";
import { Scheduler } from "../scheduler";
import { WorkflowStateStore } from "../state";
import type {
  ScheduleSpec,
  StepContext,
  StepDefinition,
  StepJobData,
  WorkflowDefinition,
  WorkflowRunState,
} from "../types";
import { buildJobName } from "./job-names";
import { resolveTransition } from "./transitions";

export interface OrchestratorOptions {
  connection: RedisOptions;
  /** Prefix applied to every BullMQ queue name. Default: `"bo."`. */
  queuePrefix?: string;
  /** Prefix for run-state keys in Redis. Default: `"bo:run:"`. */
  stateKeyPrefix?: string;
  /** Extra BullMQ worker options merged into every worker we create. */
  workerOptions?: Omit<WorkerOptions, "connection" | "settings">;
}

type RunListener = (state: WorkflowRunState) => void;

interface RegisteredStep {
  workflow: WorkflowDefinition;
  step: StepDefinition;
}

/**
 * Core runtime: owns the BullMQ queues + workers backing every registered
 * workflow, drives step-to-step transitions, honours per-step retry &
 * backoff policies, and orchestrates rollback on unrecovered failures.
 *
 * Each named step binds to exactly one queue (as declared). Multiple steps
 * – even from different workflows – may share a queue; routing uses the job
 * name, encoded as `<workflow>:<step>`.
 */
export class Orchestrator {
  private readonly workflows = new Map<string, WorkflowDefinition>();
  private readonly queues = new Map<string, Queue>();
  private readonly workers = new Map<string, Worker>();
  private readonly handlers = new Map<string, RegisteredStep>();
  private readonly listeners = new Map<string, RunListener[]>();

  readonly state: WorkflowStateStore;
  readonly rollbackExecutor: RollbackExecutor;
  private scheduler: Scheduler | null = null;

  constructor(private readonly opts: OrchestratorOptions) {
    this.state = new WorkflowStateStore({
      connection: opts.connection,
      keyPrefix: opts.stateKeyPrefix,
    });
    this.rollbackExecutor = new RollbackExecutor(this.state);
  }

  // ---------- naming -----------------------------------------------------

  private queueName(name: string): string {
    // BullMQ forbids ":" in queue names, so the default prefix uses ".".
    return `${this.opts.queuePrefix ?? "bo."}${name}`;
  }

  // ---------- registration -----------------------------------------------

  /** Register a workflow definition, wiring up its queues + workers. */
  register(def: WorkflowDefinition): this {
    if (this.workflows.has(def.name)) {
      throw new Error(`Workflow "${def.name}" is already registered`);
    }
    this.workflows.set(def.name, def);

    for (const step of Object.values(def.steps)) {
      const qName = this.queueName(step.queue);
      this.ensureQueue(qName);
      this.ensureWorker(qName);
      this.handlers.set(buildJobName(def.name, step.name), {
        workflow: def,
        step,
      });
    }
    return this;
  }

  private ensureQueue(qName: string): Queue {
    let q = this.queues.get(qName);
    if (!q) {
      q = new Queue(qName, { connection: this.opts.connection });
      this.queues.set(qName, q);
    }
    return q;
  }

  private ensureWorker(qName: string): Worker {
    let w = this.workers.get(qName);
    if (!w) {
      w = new Worker(qName, (job) => this.process(job as Job<StepJobData>), {
        ...this.opts.workerOptions,
        connection: this.opts.connection,
        settings: {
          // Single universal backoff hook – we always emit
          // `backoff: { type: "custom" }` in the job options so BullMQ
          // delegates to us for every backoff computation.
          backoffStrategy: (attemptsMade, _type, err, job) =>
            this.computeBackoff(job?.name ?? "", attemptsMade, err),
        },
      });
      w.on("error", (err) =>
        logger.error(`[orchestrator] worker "${qName}" error:`, err),
      );
      w.on("failed", (job, err) => {
        // Only act once retries are exhausted.
        if (!job) return;
        const maxAttempts = job.opts.attempts ?? 1;
        if (job.attemptsMade < maxAttempts) return;
        this.handleFinalFailure(job as Job<StepJobData>, err).catch((e) =>
          logger.error("[orchestrator] handleFinalFailure crashed:", e),
        );
      });
      this.workers.set(qName, w);
    }
    return w;
  }

  private computeBackoff(
    jobName: string,
    attemptsMade: number,
    err?: Error,
  ): number {
    const entry = this.handlers.get(jobName);
    const backoff = entry?.step.retry?.backoff;
    if (!backoff) return 0;
    return computeBackoffDelay(backoff, attemptsMade, err);
  }

  // ---------- run lifecycle ---------------------------------------------

  /**
   * Start a new run. Returns the generated runId which can be used with
   * `state.get(runId)` or `waitForRun(runId)`.
   */
  async start(workflowName: string, input: unknown = {}): Promise<string> {
    const wf = this.workflows.get(workflowName);
    if (!wf) throw new Error(`Workflow "${workflowName}" is not registered`);

    const runId = randomUUID();
    const now = Date.now();
    const runState: WorkflowRunState = {
      runId,
      workflow: wf.name,
      status: "running",
      input,
      currentStep: wf.entry,
      results: {},
      completedSteps: [],
      rollbacks: {},
      createdAt: now,
      updatedAt: now,
    };
    await this.state.create(runState);
    await this.enqueueStep(wf, wf.steps[wf.entry], {
      runId,
      workflow: wf.name,
      step: wf.entry,
      input,
      previous: undefined,
    });
    return runId;
  }

  /** Resolve once the run reaches a terminal state. */
  waitForRun(runId: string): Promise<WorkflowRunState> {
    return new Promise<WorkflowRunState>((resolve) => {
      const check = async () => {
        const current = await this.state.get(runId);
        if (current && current.status !== "running") {
          resolve(current);
          return true;
        }
        return false;
      };
      check().then((done) => {
        if (done) return;
        const listener: RunListener = (s) => {
          if (s.status === "running") return;
          this.off(runId, listener);
          resolve(s);
        };
        this.on(runId, listener);
      });
    });
  }

  // ---------- scheduling -------------------------------------------------

  /** Create or update a cron / interval schedule for a registered workflow. */
  async schedule(spec: ScheduleSpec): Promise<void> {
    if (!this.workflows.has(spec.workflow)) {
      throw new Error(
        `Cannot schedule unknown workflow "${spec.workflow}" – register it first`,
      );
    }
    this.ensureScheduler();
    await this.scheduler!.schedule(spec);
  }

  async unschedule(scheduleId: string): Promise<boolean> {
    if (!this.scheduler) return false;
    return this.scheduler.unschedule(scheduleId);
  }

  async listSchedules() {
    if (!this.scheduler) return [];
    return this.scheduler.listSchedules();
  }

  private ensureScheduler(): void {
    if (this.scheduler) return;
    this.scheduler = new Scheduler({
      connection: this.opts.connection,
      queueName: this.queueName("__schedules"),
      onTrigger: (workflow, input) => this.start(workflow, input),
    });
  }

  // ---------- shutdown ---------------------------------------------------

  /** Gracefully close every queue, worker, scheduler, and the state store. */
  async close(): Promise<void> {
    await Promise.all([...this.workers.values()].map((w) => w.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    if (this.scheduler) await this.scheduler.close();
    await this.state.close();
  }

  // ---------- internals: processor & failure handling --------------------

  private async enqueueStep(
    wf: WorkflowDefinition,
    step: StepDefinition,
    data: StepJobData,
  ): Promise<Job> {
    const qName = this.queueName(step.queue);
    const queue = this.ensureQueue(qName);
    await this.state.setCurrentStep(data.runId, step.name);
    const jobOptions = mergeJobOptions(step.retry, step.jobOptions);
    return queue.add(buildJobName(wf.name, step.name), data, jobOptions);
  }

  private async process(job: Job<StepJobData>): Promise<unknown> {
    const entry = this.handlers.get(job.name);
    if (!entry) throw new Error(`No handler registered for job "${job.name}"`);
    const { workflow, step } = entry;
    const data = job.data;

    const run = await this.state.get(data.runId);
    if (!run) throw new Error(`Run "${data.runId}" not found for job "${job.name}"`);
    // Defensive: if the run has already terminated (e.g. a parallel branch
    // failed and rolled back), drop stale jobs silently.
    if (run.status !== "running") return;

    const ctx: StepContext = {
      runId: data.runId,
      workflow: workflow.name,
      step: step.name,
      input: data.input,
      previous: data.previous,
      results: run.results,
      attempt: job.attemptsMade + 1,
    };

    const result = await step.handler(ctx); // May throw -> BullMQ retries
    await this.state.recordResult(data.runId, step.name, result);

    // Re-read state so we hand fresh `results` to dynamic resolvers.
    const updated = (await this.state.get(data.runId))!;
    const resolverCtx: StepContext = { ...ctx, results: updated.results };

    const nextSteps = resolveTransition(step.onSuccess, result, resolverCtx);
    if (nextSteps.length === 0) {
      const final = await this.state.update(data.runId, (s) => {
        s.currentStep = null;
        s.status = "completed";
      });
      this.emit(data.runId, final);
      return result;
    }

    for (const nextName of nextSteps) {
      const nextStep = workflow.steps[nextName];
      if (!nextStep) {
        const fail = await this.state.setStatus(data.runId, "failed", {
          step: step.name,
          message: `transition target "${nextName}" does not exist`,
        });
        this.emit(data.runId, fail);
        throw new Error(
          `Workflow "${workflow.name}" step "${step.name}" transitioned to unknown step "${nextName}"`,
        );
      }
      await this.enqueueStep(workflow, nextStep, {
        runId: data.runId,
        workflow: workflow.name,
        step: nextName,
        input: data.input,
        previous: result,
      });
    }

    return result;
  }

  /**
   * Invoked (via the worker `failed` event) when a step has exhausted all
   * retry attempts. Routes to `onFailure` if defined, otherwise triggers
   * rollback of every completed step.
   */
  private async handleFinalFailure(
    job: Job<StepJobData>,
    err: Error,
  ): Promise<void> {
    const entry = this.handlers.get(job.name);
    if (!entry) return;
    const { workflow, step } = entry;
    const data = job.data;

    const run = await this.state.get(data.runId);
    if (!run || run.status !== "running") return;

    const ctx: StepContext = {
      runId: data.runId,
      workflow: workflow.name,
      step: step.name,
      input: data.input,
      previous: data.previous,
      results: run.results,
      attempt: job.attemptsMade,
    };

    if (step.onFailure) {
      const nextSteps = resolveTransition(
        step.onFailure,
        { error: err.message },
        ctx,
      );
      if (nextSteps.length > 0) {
        for (const nextName of nextSteps) {
          const nextStep = workflow.steps[nextName];
          if (!nextStep) continue;
          await this.enqueueStep(workflow, nextStep, {
            runId: data.runId,
            workflow: workflow.name,
            step: nextName,
            input: data.input,
            previous: { error: err.message },
          });
        }
        return;
      }
    }

    // No onFailure branch: record the failure then unwind via rollback.
    const hasAnyRollback = run.completedSteps.some(
      (n) => typeof workflow.steps[n]?.rollback === "function",
    );

    if (!hasAnyRollback) {
      const final = await this.state.setStatus(data.runId, "failed", {
        step: step.name,
        message: err.message,
      });
      this.emit(data.runId, final);
      return;
    }

    const finalState = await this.rollbackExecutor.execute(run, workflow, {
      failedStep: step.name,
      error: err,
    });
    this.emit(data.runId, finalState);
  }

  // ---------- tiny per-run event bus -------------------------------------

  private on(runId: string, fn: RunListener): void {
    const arr = this.listeners.get(runId) ?? [];
    arr.push(fn);
    this.listeners.set(runId, arr);
  }

  private off(runId: string, fn: RunListener): void {
    const arr = this.listeners.get(runId);
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }

  private emit(runId: string, state: WorkflowRunState): void {
    const arr = this.listeners.get(runId);
    if (arr) for (const fn of [...arr]) fn(state);
    if (state.status !== "running") this.listeners.delete(runId);
  }
}
