import { Redis } from "ioredis";
import {
  RollbackExecutor,
  WorkflowStateStore,
  redisConnection,
  type WorkflowDefinition,
  type WorkflowRunState,
} from "../src";

describe("RollbackExecutor", () => {
  const prefix = `bo:test:rollback:${Date.now()}:`;
  let redis: Redis;
  let store: WorkflowStateStore;
  let executor: RollbackExecutor;

  beforeAll(() => {
    redis = new Redis(redisConnection);
    store = new WorkflowStateStore({ connection: redis, keyPrefix: prefix });
    executor = new RollbackExecutor(store);
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  });

  const makeRun = (runId: string, completed: string[]): WorkflowRunState => ({
    runId,
    workflow: "wf",
    status: "running",
    input: { orderId: 42 },
    currentStep: "failing-step",
    results: Object.fromEntries(completed.map((n) => [n, `result-${n}`])),
    completedSteps: [...completed],
    rollbacks: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  it("invokes rollback handlers in reverse completion order", async () => {
    const trace: string[] = [];
    const wf: WorkflowDefinition = {
      name: "wf",
      entry: "a",
      steps: {
        a: { name: "a", queue: "q", handler: async () => 1, rollback: async () => { trace.push("a"); } },
        b: { name: "b", queue: "q", handler: async () => 2, rollback: async () => { trace.push("b"); } },
        c: { name: "c", queue: "q", handler: async () => 3, rollback: async () => { trace.push("c"); } },
      },
    };

    const runId = "r1";
    await store.create(makeRun(runId, ["a", "b", "c"]));

    const final = await executor.execute(await store.get(runId) as WorkflowRunState, wf, {
      failedStep: "d",
      error: new Error("boom"),
    });

    expect(trace).toEqual(["c", "b", "a"]);
    expect(final.status).toBe("rolled_back");
    expect(final.error).toEqual({ step: "d", message: "boom" });
    expect(final.rollbacks).toEqual({
      a: { status: "succeeded" },
      b: { status: "succeeded" },
      c: { status: "succeeded" },
    });
  });

  it("passes originalResult, failedStep and error to each handler", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const wf: WorkflowDefinition = {
      name: "wf",
      entry: "a",
      steps: {
        a: {
          name: "a", queue: "q", handler: async () => "A",
          rollback: async (ctx) => {
            seen.push({
              step: ctx.step,
              originalResult: ctx.originalResult,
              failedStep: ctx.failedStep,
              error: ctx.error.message,
            });
          },
        },
      },
    };

    const runId = "r2";
    await store.create(makeRun(runId, ["a"]));
    await executor.execute(await store.get(runId) as WorkflowRunState, wf, {
      failedStep: "b",
      error: new Error("nope"),
    });

    expect(seen).toEqual([
      { step: "a", originalResult: "result-a", failedStep: "b", error: "nope" },
    ]);
  });

  it("continues when a rollback handler throws and marks status rollback_failed", async () => {
    const trace: string[] = [];
    const wf: WorkflowDefinition = {
      name: "wf",
      entry: "a",
      steps: {
        a: { name: "a", queue: "q", handler: async () => 1, rollback: async () => { trace.push("a"); } },
        b: { name: "b", queue: "q", handler: async () => 2, rollback: async () => { trace.push("b"); throw new Error("b-rb-failed"); } },
        c: { name: "c", queue: "q", handler: async () => 3, rollback: async () => { trace.push("c"); } },
      },
    };

    const runId = "r3";
    await store.create(makeRun(runId, ["a", "b", "c"]));
    const final = await executor.execute(await store.get(runId) as WorkflowRunState, wf, {
      failedStep: "d",
      error: new Error("boom"),
    });

    expect(trace).toEqual(["c", "b", "a"]);
    expect(final.status).toBe("rollback_failed");
    expect(final.rollbacks).toEqual({
      a: { status: "succeeded" },
      b: { status: "failed", error: "b-rb-failed" },
      c: { status: "succeeded" },
    });
  });

  it("skips steps that have no rollback handler", async () => {
    const trace: string[] = [];
    const wf: WorkflowDefinition = {
      name: "wf",
      entry: "a",
      steps: {
        a: { name: "a", queue: "q", handler: async () => 1, rollback: async () => { trace.push("a"); } },
        b: { name: "b", queue: "q", handler: async () => 2 }, // no rollback
        c: { name: "c", queue: "q", handler: async () => 3, rollback: async () => { trace.push("c"); } },
      },
    };

    const runId = "r4";
    await store.create(makeRun(runId, ["a", "b", "c"]));
    const final = await executor.execute(await store.get(runId) as WorkflowRunState, wf, {
      failedStep: "d",
      error: new Error("x"),
    });

    expect(trace).toEqual(["c", "a"]);
    expect(final.status).toBe("rolled_back");
    expect(final.rollbacks).toEqual({
      a: { status: "succeeded" },
      c: { status: "succeeded" },
    });
  });
});
