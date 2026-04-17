import { Redis, RedisOptions } from "ioredis";
import type { WorkflowRunState, WorkflowRunStatus } from "../types";

export interface StateStoreOptions {
  connection: RedisOptions | Redis;
  /** Key prefix for all workflow-run keys. Default: `"bo:run:"`. */
  keyPrefix?: string;
}

/**
 * Redis-backed store for per-run workflow state. Each run is stored as a
 * single JSON document at `<prefix><runId>` so it can be fetched atomically
 * and inspected trivially via `redis-cli GET`.
 *
 * The store exposes a small, focused surface – higher-level modules compose
 * these primitives to mutate state (e.g. the orchestrator updates
 * `currentStep` + `results`, the rollback executor updates `rollbacks`).
 */
export class WorkflowStateStore {
  private readonly redis: Redis;
  private readonly prefix: string;
  private readonly ownsConnection: boolean;

  constructor(opts: StateStoreOptions) {
    if (opts.connection instanceof Redis) {
      this.redis = opts.connection;
      this.ownsConnection = false;
    } else {
      this.redis = new Redis(opts.connection);
      this.ownsConnection = true;
    }
    this.prefix = opts.keyPrefix ?? "bo:run:";
  }

  private key(runId: string): string {
    return `${this.prefix}${runId}`;
  }

  async create(state: WorkflowRunState): Promise<void> {
    await this.redis.set(this.key(state.runId), JSON.stringify(state));
  }

  async get(runId: string): Promise<WorkflowRunState | null> {
    const raw = await this.redis.get(this.key(runId));
    return raw ? (JSON.parse(raw) as WorkflowRunState) : null;
  }

  /**
   * Load -> mutate -> save. Not atomic across concurrent updates, but
   * BullMQ serialises work per-queue so each run is effectively modified
   * by one worker at a time.
   */
  async update(
    runId: string,
    mutator: (state: WorkflowRunState) => void,
  ): Promise<WorkflowRunState> {
    const state = await this.get(runId);
    if (!state) throw new Error(`Workflow run "${runId}" not found`);
    mutator(state);
    state.updatedAt = Date.now();
    await this.redis.set(this.key(runId), JSON.stringify(state));
    return state;
  }

  async recordResult(
    runId: string,
    step: string,
    result: unknown,
  ): Promise<WorkflowRunState> {
    return this.update(runId, (s) => {
      s.results[step] = result;
      if (!s.completedSteps.includes(step)) s.completedSteps.push(step);
    });
  }

  async setCurrentStep(
    runId: string,
    step: string | null,
  ): Promise<WorkflowRunState> {
    return this.update(runId, (s) => {
      s.currentStep = step;
    });
  }

  async setStatus(
    runId: string,
    status: WorkflowRunStatus,
    error?: { step: string; message: string },
  ): Promise<WorkflowRunState> {
    return this.update(runId, (s) => {
      s.status = status;
      if (error) s.error = error;
    });
  }

  async delete(runId: string): Promise<void> {
    await this.redis.del(this.key(runId));
  }

  async close(): Promise<void> {
    if (this.ownsConnection) {
      await this.redis.quit();
    }
  }
}
