import { Redis } from "ioredis";
import { redisConnection, WorkflowStateStore } from "../src";
import type { WorkflowRunState } from "../src";

describe("WorkflowStateStore", () => {
  const prefix = `bo:test:${Date.now()}:`;
  let redis: Redis;
  let store: WorkflowStateStore;

  beforeAll(() => {
    redis = new Redis(redisConnection);
    store = new WorkflowStateStore({ connection: redis, keyPrefix: prefix });
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  });

  const baseState = (runId: string): WorkflowRunState => ({
    runId,
    workflow: "wf",
    status: "running",
    input: { n: 1 },
    currentStep: "a",
    results: {},
    completedSteps: [],
    rollbacks: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  it("creates and reads run state", async () => {
    const runId = "r1";
    await store.create(baseState(runId));
    const s = await store.get(runId);
    expect(s?.workflow).toBe("wf");
    expect(s?.status).toBe("running");
    expect(s?.completedSteps).toEqual([]);
  });

  it("recordResult appends to completedSteps in order", async () => {
    const runId = "r2";
    await store.create(baseState(runId));
    await store.recordResult(runId, "a", 1);
    await store.recordResult(runId, "b", 2);
    const s = await store.get(runId);
    expect(s?.completedSteps).toEqual(["a", "b"]);
    expect(s?.results).toEqual({ a: 1, b: 2 });
  });

  it("recordResult is idempotent in completedSteps", async () => {
    const runId = "r2b";
    await store.create(baseState(runId));
    await store.recordResult(runId, "a", 1);
    await store.recordResult(runId, "a", 2); // same step twice
    const s = await store.get(runId);
    expect(s?.completedSteps).toEqual(["a"]);
    expect(s?.results.a).toBe(2);
  });

  it("sets status and error", async () => {
    const runId = "r3";
    await store.create(baseState(runId));
    const s = await store.setStatus(runId, "failed", { step: "a", message: "boom" });
    expect(s.status).toBe("failed");
    expect(s.error).toEqual({ step: "a", message: "boom" });
  });

  it("throws when updating a missing run", async () => {
    await expect(store.recordResult("missing", "a", 1)).rejects.toThrow(/not found/);
  });

  it("deletes run state", async () => {
    const runId = "r4";
    await store.create(baseState(runId));
    await store.delete(runId);
    expect(await store.get(runId)).toBeNull();
  });
});
