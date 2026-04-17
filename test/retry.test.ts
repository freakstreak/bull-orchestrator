import { Redis } from "ioredis";
import { defineWorkflow, Orchestrator, redisConnection } from "../src";

jest.setTimeout(30_000);

describe("Orchestrator retries + backoff (integration)", () => {
  const suiteId = Date.now().toString(36);
  const queuePrefix = `bo-retry-${suiteId}.`;
  const stateKeyPrefix = `bo-retry-${suiteId}:run:`;
  let cleanup: Redis;

  beforeAll(() => {
    cleanup = new Redis(redisConnection);
  });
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

  it("retries a failing step the configured number of times then succeeds", async () => {
    let calls = 0;
    const wf = defineWorkflow(`retry-ok-${suiteId}`)
      .step(
        "flaky",
        { queue: "flaky", retry: { attempts: 3, backoff: { type: "fixed", delay: 10 } } },
        async (ctx) => {
          calls++;
          if (calls < 3) throw new Error(`attempt ${calls} failed`);
          return { attempt: ctx.attempt, calls };
        },
      )
      .build();

    const o = orch().register(wf);
    const runId = await o.start(wf.name, {});
    const final = await o.waitForRun(runId);

    expect(calls).toBe(3);
    expect(final.status).toBe("completed");
    expect(final.results["flaky"]).toEqual({ attempt: 3, calls: 3 });

    await o.close();
  });

  it("gives up after retries are exhausted and runs onFailure branch", async () => {
    let calls = 0;
    const wf = defineWorkflow(`retry-exhaust-${suiteId}`)
      .step(
        "always-fails",
        { queue: "always", retry: { attempts: 2, backoff: { type: "fixed", delay: 10 } } },
        async () => { calls++; throw new Error("never works"); },
      )
        .onFailure("handle")
      .step("handle", { queue: "always" }, async (ctx) => ({ handled: (ctx.previous as { error: string }).error }))
      .build();

    const o = orch().register(wf);
    const runId = await o.start(wf.name, {});
    const final = await o.waitForRun(runId);

    expect(calls).toBe(2);
    expect(final.status).toBe("completed");
    expect(final.results["handle"]).toEqual({ handled: "never works" });

    await o.close();
  });

  it("uses custom backoff function delays between attempts", async () => {
    const computeCalls: number[] = [];
    let handlerCalls = 0;

    const wf = defineWorkflow(`retry-custom-${suiteId}`)
      .step(
        "compute-backoff",
        {
          queue: "custom-bo",
          retry: {
            attempts: 3,
            backoff: {
              type: "custom",
              compute: (attemptsMade) => {
                computeCalls.push(attemptsMade);
                return 5;
              },
            },
          },
        },
        async () => { handlerCalls++; throw new Error("fail"); },
      )
      .build();

    const o = orch().register(wf);
    const runId = await o.start(wf.name, {});
    const final = await o.waitForRun(runId);

    expect(handlerCalls).toBe(3);
    expect(computeCalls).toEqual([1, 2]); // invoked after attempts 1 and 2
    expect(final.status).toBe("failed");

    await o.close();
  });
});
