import { defineWorkflow, WorkflowValidationError } from "../src";

const noop = async () => undefined;

describe("WorkflowBuilder (DSL)", () => {
  it("builds a valid linear workflow", () => {
    const wf = defineWorkflow("linear")
      .step("a", { queue: "qa" }, noop)
        .onSuccess("b")
      .step("b", { queue: "qb" }, noop)
        .onSuccess("c")
      .step("c", { queue: "qc" }, noop)
      .build();

    expect(wf.name).toBe("linear");
    expect(wf.entry).toBe("a");
    expect(Object.keys(wf.steps)).toEqual(["a", "b", "c"]);
    expect(wf.steps.a.queue).toBe("qa");
    expect(wf.steps.a.onSuccess).toBe("b");
    expect(wf.steps.c.onSuccess).toBeUndefined();
  });

  it("uses first declared step as default entry and allows override", () => {
    const wf = defineWorkflow("override")
      .step("a", { queue: "q" }, noop)
        .onSuccess("b")
      .step("b", { queue: "q" }, noop)
      .entry("a")
      .build();

    expect(wf.entry).toBe("a");
  });

  it("supports onFailure branching and fan-out arrays", () => {
    const wf = defineWorkflow("branch")
      .step("a", { queue: "q" }, noop)
        .onSuccess(["b", "c"])
        .onFailure("c")
      .step("b", { queue: "q" }, noop)
      .step("c", { queue: "q" }, noop)
      .build();

    expect(wf.steps.a.onSuccess).toEqual(["b", "c"]);
    expect(wf.steps.a.onFailure).toBe("c");
  });

  it("rejects duplicate step names at declaration time", () => {
    expect(() =>
      defineWorkflow("dup")
        .step("a", { queue: "q" }, noop)
        .step("a", { queue: "q" }, noop),
    ).toThrow(/already defined/);
  });

  it("runs graph validation on build()", () => {
    expect(() =>
      defineWorkflow("bad")
        .step("a", { queue: "q" }, noop)
          .onSuccess("missing")
        .build(),
    ).toThrow(WorkflowValidationError);
  });

  it("attaches per-step retry policy and raw job options", () => {
    const wf = defineWorkflow("opts")
      .step(
        "a",
        {
          queue: "q",
          retry: { attempts: 3, backoff: { type: "exponential", delay: 100 } },
          jobOptions: { delay: 50 },
        },
        noop,
      )
      .build();
    expect(wf.steps.a.retry).toEqual({
      attempts: 3,
      backoff: { type: "exponential", delay: 100 },
    });
    expect(wf.steps.a.jobOptions).toEqual({ delay: 50 });
  });

  it("attaches rollback handler via .rollback()", () => {
    const rb = jest.fn(async () => undefined);
    const wf = defineWorkflow("rb")
      .step("a", { queue: "q" }, noop)
        .rollback(rb)
      .build();
    expect(wf.steps.a.rollback).toBe(rb);
  });
});
