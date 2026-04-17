import { validateCronPattern } from "../src";

describe("validateCronPattern", () => {
  it("accepts 5-field expressions", () => {
    expect(() => validateCronPattern("* * * * *")).not.toThrow();
    expect(() => validateCronPattern("0 0 * * *")).not.toThrow();
  });

  it("accepts 6-field expressions", () => {
    expect(() => validateCronPattern("0 0 0 * * *")).not.toThrow();
  });

  it("rejects empty and non-string input", () => {
    expect(() => validateCronPattern("")).toThrow(/non-empty string/);
    expect(() => validateCronPattern("   ")).toThrow(/non-empty string/);
    // @ts-expect-error intentional bad type
    expect(() => validateCronPattern(undefined)).toThrow();
  });

  it("rejects wrong field count with a helpful message", () => {
    expect(() => validateCronPattern("* * *")).toThrow(/5 or 6 whitespace-separated fields/);
    expect(() => validateCronPattern("* * * * * * *")).toThrow(/5 or 6 whitespace-separated fields/);
  });
});
