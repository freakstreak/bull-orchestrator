import { computeBackoffDelay } from "../src";

describe("computeBackoffDelay", () => {
  it("returns fixed delay regardless of attempt count", () => {
    const s = { type: "fixed", delay: 250 } as const;
    expect(computeBackoffDelay(s, 1)).toBe(250);
    expect(computeBackoffDelay(s, 5)).toBe(250);
  });

  it("clamps negative fixed delay to zero", () => {
    expect(computeBackoffDelay({ type: "fixed", delay: -10 }, 1)).toBe(0);
  });

  it("doubles exponential backoff with each attempt", () => {
    const s = { type: "exponential", delay: 100 } as const;
    // attemptsMade=1 -> 100 * 2^0 = 100
    expect(computeBackoffDelay(s, 1)).toBe(100);
    expect(computeBackoffDelay(s, 2)).toBe(200);
    expect(computeBackoffDelay(s, 3)).toBe(400);
    expect(computeBackoffDelay(s, 5)).toBe(1600);
  });

  it("caps exponential backoff at `max`", () => {
    const s = { type: "exponential", delay: 100, max: 500 } as const;
    expect(computeBackoffDelay(s, 1)).toBe(100);
    expect(computeBackoffDelay(s, 2)).toBe(200);
    expect(computeBackoffDelay(s, 3)).toBe(400);
    expect(computeBackoffDelay(s, 4)).toBe(500);
    expect(computeBackoffDelay(s, 10)).toBe(500);
  });

  it("delegates to custom compute function", () => {
    const compute = jest.fn((n: number) => n * 10);
    const s = { type: "custom" as const, compute };
    const err = new Error("boom");
    expect(computeBackoffDelay(s, 3, err)).toBe(30);
    expect(compute).toHaveBeenCalledWith(3, err);
  });

  it("clamps negative custom delay to zero", () => {
    const s = { type: "custom" as const, compute: () => -100 };
    expect(computeBackoffDelay(s, 1)).toBe(0);
  });
});
