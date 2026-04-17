import { Redis } from "ioredis";
import { defineWorkflow, Orchestrator, redisConnection } from "../src";

jest.setTimeout(30_000);

describe("Orchestrator", () => {
  const suiteId = Date.now().toString(36);
  const queuePrefix = `bo-test-${suiteId}.`;
  const stateKeyPrefix = `bo-test-${suiteId}:run:`;
  let cleanup: Redis;

  beforeAll(() => {
    cleanup = new Redis(redisConnection);
  });

  afterAll(async () => {
    const keys = await cleanup.keys(`*${suiteId}*`);
    if (keys.length) await cleanup.del(...keys);
    await cleanup.quit();
  });

  const newOrchestrator = () =>
    new Orchestrator({
      connection: { ...redisConnection, maxRetriesPerRequest: null },
      queuePrefix,
      stateKeyPrefix,
    });

  it("executes a linear workflow end-to-end and records completedSteps in order", async () => {
    const trace: string[] = [];
    const wf = defineWorkflow(`linear-${suiteId}`)
      .step("double", { queue: "math" }, async (ctx) => {
        trace.push("double");
        return (ctx.input as { n: number }).n * 2;
      })
        .onSuccess("stringify")
      .step("stringify", { queue: "format" }, async (ctx) => {
        trace.push("stringify");
        return `value=${ctx.previous}`;
      })
        .onSuccess("finalize")
      .step("finalize", { queue: "format" }, async (ctx) => {
        trace.push("finalize");
        return { summary: ctx.previous, doubled: ctx.results["double"] };
      })
      .build();

    const orch = newOrchestrator().register(wf);
    const runId = await orch.start(wf.name, { n: 21 });
    const final = await orch.waitForRun(runId);

    expect(final.status).toBe("completed");
    expect(trace).toEqual(["double", "stringify", "finalize"]);
    expect(final.completedSteps).toEqual(["double", "stringify", "finalize"]);
    expect(final.results["finalize"]).toEqual({ summary: "value=42", doubled: 42 });
    expect(final.currentStep).toBeNull();
    expect(await orch.state.get(runId)).not.toBeNull();

    await orch.close();
  });

  it("routes to onFailure branch when a step throws (no rollback)", async () => {
    const trace: string[] = [];
    const wf = defineWorkflow(`branch-${suiteId}`)
      .step("risky", { queue: "risk" }, async () => {
        trace.push("risky");
        throw new Error("nope");
      })
        .onSuccess("ok")
        .onFailure("recover")
      .step("ok", { queue: "risk" }, async () => "ok")
      .step("recover", { queue: "recovery" }, async (ctx) => {
        trace.push("recover");
        return { recoveredFrom: (ctx.previous as { error: string }).error };
      })
      .build();

    const orch = newOrchestrator().register(wf);
    const runId = await orch.start(wf.name, {});
    const final = await orch.waitForRun(runId);

    expect(trace).toEqual(["risky", "recover"]);
    expect(final.status).toBe("completed");
    expect(final.results["recover"]).toEqual({ recoveredFrom: "nope" });
    expect(final.results).not.toHaveProperty("ok");

    await orch.close();
  });

  it("marks run failed when a step throws with no onFailure and no rollback", async () => {
    const wf = defineWorkflow(`fail-${suiteId}`)
      .step("boom", { queue: "explode" }, async () => { throw new Error("kaboom"); })
      .build();

    const orch = newOrchestrator().register(wf);
    const runId = await orch.start(wf.name, {});
    const final = await orch.waitForRun(runId);

    expect(final.status).toBe("failed");
    expect(final.error?.step).toBe("boom");
    expect(final.error?.message).toBe("kaboom");

    await orch.close();
  });

  it("supports dynamic transition resolvers", async () => {
    const wf = defineWorkflow(`dyn-${suiteId}`)
      .step("decide", { queue: "route" }, async (ctx) => (ctx.input as { kind: string }).kind)
        .onSuccess((result) => (result === "A" ? "pathA" : "pathB"))
      .step("pathA", { queue: "route" }, async () => "went-A")
      .step("pathB", { queue: "route" }, async () => "went-B")
      .build();

    const orch = newOrchestrator().register(wf);

    const runA = await orch.start(wf.name, { kind: "A" });
    const finA = await orch.waitForRun(runA);
    expect(finA.results["pathA"]).toBe("went-A");
    expect(finA.results).not.toHaveProperty("pathB");

    const runB = await orch.start(wf.name, { kind: "B" });
    const finB = await orch.waitForRun(runB);
    expect(finB.results["pathB"]).toBe("went-B");

    await orch.close();
  });

  it("binds each step to its declared queue (job lands on correct BullMQ queue)", async () => {
    const seen: Record<string, string> = {};
    const wf = defineWorkflow(`queues-${suiteId}`)
      .step("s1", { queue: "alpha" }, async () => "r1")
        .onSuccess("s2")
      .step("s2", { queue: "beta" }, async () => "r2")
      .build();

    const orch = newOrchestrator().register(wf);

    let remaining = Object.keys(wf.steps).length;
    const allDone = new Promise<void>((resolve) => {
      for (const w of (orch as any).workers.values()) {
        w.on("completed", (job: any) => {
          seen[job.name.split(":")[1]] = job.queueName;
          if (--remaining === 0) resolve();
        });
      }
    });

    await orch.start(wf.name, {});
    await allDone;

    expect(seen["s1"]).toBe(`${queuePrefix}alpha`);
    expect(seen["s2"]).toBe(`${queuePrefix}beta`);

    await orch.close();
  });
});
