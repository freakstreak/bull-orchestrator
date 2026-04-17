import { mergeJobOptions, toBullMQJobOptions } from "../src";

describe("retry policy -> BullMQ JobOptions", () => {
  it("returns empty options when no policy is supplied", () => {
    expect(toBullMQJobOptions(undefined)).toEqual({});
  });

  it("maps attempts only when no backoff is given", () => {
    expect(toBullMQJobOptions({ attempts: 5 })).toEqual({ attempts: 5 });
  });

  it("always emits backoff type 'custom' (handled by worker hook)", () => {
    expect(
      toBullMQJobOptions({
        attempts: 3,
        backoff: { type: "fixed", delay: 100 },
      }),
    ).toEqual({ attempts: 3, backoff: { type: "custom" } });

    expect(
      toBullMQJobOptions({
        attempts: 3,
        backoff: { type: "exponential", delay: 100, max: 1000 },
      }),
    ).toEqual({ attempts: 3, backoff: { type: "custom" } });

    expect(
      toBullMQJobOptions({
        attempts: 3,
        backoff: { type: "custom", compute: () => 42 },
      }),
    ).toEqual({ attempts: 3, backoff: { type: "custom" } });
  });

  it("merges raw JobOptions on top (overrides win)", () => {
    const merged = mergeJobOptions(
      { attempts: 3, backoff: { type: "fixed", delay: 100 } },
      { attempts: 10, delay: 500 },
    );
    expect(merged).toEqual({
      attempts: 10, // overridden
      backoff: { type: "custom" },
      delay: 500,
    });
  });
});
