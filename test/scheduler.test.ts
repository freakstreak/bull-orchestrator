import { Redis } from "ioredis";
import { defineWorkflow, Orchestrator, redisConnection } from "../src";

jest.setTimeout(30_000);

describe("Scheduler (cron + interval)", () => {
  const suiteId = Date.now().toString(36);
  const queuePrefix = `bo-sched-${suiteId}.`;
  const stateKeyPrefix = `bo-sched-${suiteId}:run:`;
  let cleanup: Redis;

  beforeAll(() => { cleanup = new Redis(redisConnection); });
  afterAll(async () => {
    const keys = await cleanup.keys(`*${suiteId}*`);
    if (keys.length) await cleanup.del(...keys);
    await cleanup.quit();
  });

  const newOrch = () =>
    new Orchestrator({
      connection: { ...redisConnection, maxRetriesPerRequest: null },
      queuePrefix,
      stateKeyPrefix,
    });

  const buildWf = (name: string, onRun: () => void) =>
    defineWorkflow(name)
      .step("noop", { queue: "sched-noop" }, async () => { onRun(); return "ok"; })
      .build();

  it("refuses to schedule an unregistered workflow", async () => {
    const o = newOrch();
    await expect(
      o.schedule({ scheduleId: "x", workflow: "nope", cron: "* * * * *" }),
    ).rejects.toThrow(/not registered|unknown workflow/i);
    await o.close();
  });

  it("requires exactly one of cron / every", async () => {
    const o = newOrch().register(buildWf(`wf-req-${suiteId}`, () => {}));
    await expect(
      o.schedule({ scheduleId: "id1", workflow: `wf-req-${suiteId}` }),
    ).rejects.toThrow(/requires either "cron" or "every"/);
    await expect(
      o.schedule({
        scheduleId: "id2",
        workflow: `wf-req-${suiteId}`,
        cron: "* * * * *",
        every: 1000,
      }),
    ).rejects.toThrow(/cannot set both/);
    await o.close();
  });

  it("validates cron pattern before upserting", async () => {
    const o = newOrch().register(buildWf(`wf-cron-${suiteId}`, () => {}));
    await expect(
      o.schedule({
        scheduleId: "bad",
        workflow: `wf-cron-${suiteId}`,
        cron: "not-a-cron",
      }),
    ).rejects.toThrow(/5 or 6 whitespace-separated fields/);
    await o.close();
  });

  it("fires an interval schedule and triggers a new workflow run", async () => {
    let runs = 0;
    const wfName = `wf-int-${suiteId}`;
    const o = newOrch().register(buildWf(wfName, () => { runs++; }));

    await o.schedule({
      scheduleId: `int-${suiteId}`,
      workflow: wfName,
      every: 500,
      limit: 2,
    });

    // Wait for at least one trigger (500ms interval, safety wait ~3s).
    const started = Date.now();
    while (runs === 0 && Date.now() - started < 5000) {
      await new Promise((r) => setTimeout(r, 100));
    }

    expect(runs).toBeGreaterThanOrEqual(1);

    const schedules = await o.listSchedules();
    expect(schedules.some((s) => s.key === `int-${suiteId}`)).toBe(true);

    const removed = await o.unschedule(`int-${suiteId}`);
    expect(removed).toBe(true);

    await o.close();
  });
});
