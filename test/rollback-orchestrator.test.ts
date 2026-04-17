import { Redis } from "ioredis";
import { defineWorkflow, Orchestrator, redisConnection } from "../src";

jest.setTimeout(30_000);

describe("Orchestrator + rollback (integration)", () => {
  const suiteId = Date.now().toString(36);
  const queuePrefix = `bo-roll-${suiteId}.`;
  const stateKeyPrefix = `bo-roll-${suiteId}:run:`;
  let cleanup: Redis;

  beforeAll(() => { cleanup = new Redis(redisConnection); });
  afterAll(async () => {
    const keys = await cleanup.keys(`*${suiteId}*`);
    if (keys.length) await cleanup.del(...keys);
    await cleanup.quit();
  });

  const orch = () =>
    new Orchestrator({
      connection: { ...redisConnection, maxRetriesPerRequest: null },
      queuePrefix,
      stateKeyPrefix,
    });

  it("runs rollbacks for completed steps in reverse order when a later step fails", async () => {
    const trace: string[] = [];
    const wf = defineWorkflow(`saga-${suiteId}`)
      .step("reserve", { queue: "inv" }, async () => { trace.push("reserve"); return { reservationId: "r1" }; })
        .rollback(async (ctx) => { trace.push(`undo-reserve:${(ctx.originalResult as any).reservationId}`); })
        .onSuccess("charge")
      .step("charge", { queue: "pay" }, async () => { trace.push("charge"); return { paymentId: "p1" }; })
        .rollback(async (ctx) => { trace.push(`refund:${(ctx.originalResult as any).paymentId}`); })
        .onSuccess("ship")
      .step("ship", { queue: "ship" }, async () => { trace.push("ship"); throw new Error("out of stock"); })
      .build();

    const o = orch().register(wf);
    const runId = await o.start(wf.name, {});
    const final = await o.waitForRun(runId);

    expect(trace).toEqual(["reserve", "charge", "ship", "refund:p1", "undo-reserve:r1"]);
    expect(final.status).toBe("rolled_back");
    expect(final.error).toEqual({ step: "ship", message: "out of stock" });
    expect(final.rollbacks).toEqual({
      reserve: { status: "succeeded" },
      charge: { status: "succeeded" },
    });

    await o.close();
  });

  it("marks status rollback_failed if a compensation handler itself throws", async () => {
    const wf = defineWorkflow(`saga-fail-${suiteId}`)
      .step("a", { queue: "inv" }, async () => 1)
        .rollback(async () => { throw new Error("cannot undo"); })
        .onSuccess("b")
      .step("b", { queue: "ship" }, async () => { throw new Error("bad"); })
      .build();

    const o = orch().register(wf);
    const runId = await o.start(wf.name, {});
    const final = await o.waitForRun(runId);

    expect(final.status).toBe("rollback_failed");
    expect(final.rollbacks.a).toEqual({ status: "failed", error: "cannot undo" });

    await o.close();
  });

  it("does not rollback when an onFailure branch handles the failure", async () => {
    let rollbackCalled = false;
    const wf = defineWorkflow(`saga-onfail-${suiteId}`)
      .step("a", { queue: "inv" }, async () => 1)
        .rollback(async () => { rollbackCalled = true; })
        .onSuccess("b")
      .step("b", { queue: "ship" }, async () => { throw new Error("boom"); })
        .onFailure("handled")
      .step("handled", { queue: "ship" }, async () => "done")
      .build();

    const o = orch().register(wf);
    const runId = await o.start(wf.name, {});
    const final = await o.waitForRun(runId);

    expect(rollbackCalled).toBe(false);
    expect(final.status).toBe("completed");
    expect(final.results["handled"]).toBe("done");

    await o.close();
  });

  it("retries first, then rolls back only after retries are exhausted", async () => {
    let calls = 0;
    const rollbackCalls: number[] = [];

    const wf = defineWorkflow(`saga-retry-${suiteId}`)
      .step("setup", { queue: "inv" }, async () => { calls++; return "setup-ok"; })
        .rollback(async () => { rollbackCalls.push(calls); })
        .onSuccess("crash")
      .step(
        "crash",
        { queue: "inv", retry: { attempts: 2, backoff: { type: "fixed", delay: 5 } } },
        async () => { calls++; throw new Error("always"); },
      )
      .build();

    const o = orch().register(wf);
    const runId = await o.start(wf.name, {});
    const final = await o.waitForRun(runId);

    // setup once + crash twice
    expect(calls).toBe(3);
    // rollback runs exactly once, after both retries exhausted
    expect(rollbackCalls.length).toBe(1);
    expect(final.status).toBe("rolled_back");

    await o.close();
  });
});
