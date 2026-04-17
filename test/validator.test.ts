import { validateWorkflow, WorkflowValidationError } from "../src";
import type { WorkflowDefinition } from "../src";

const h = async () => undefined;

const make = (over: Partial<WorkflowDefinition>): WorkflowDefinition => ({
  name: "wf",
  entry: "a",
  steps: {},
  ...over,
});

describe("validateWorkflow", () => {
  it("accepts a valid DAG", () => {
    const wf = make({
      steps: {
        a: { name: "a", queue: "q", handler: h, onSuccess: "b", onFailure: "c" },
        b: { name: "b", queue: "q", handler: h },
        c: { name: "c", queue: "q", handler: h },
      },
    });
    expect(() => validateWorkflow(wf)).not.toThrow();
  });

  it("rejects empty workflows", () => {
    expect(() => validateWorkflow(make({ steps: {} }))).toThrow(WorkflowValidationError);
  });

  it("rejects unknown entry", () => {
    const wf = make({
      entry: "nope",
      steps: { a: { name: "a", queue: "q", handler: h } },
    });
    expect(() => validateWorkflow(wf)).toThrow(/entry step "nope"/);
  });

  it("rejects step without a queue", () => {
    const wf = make({
      steps: { a: { name: "a", queue: "", handler: h } },
    });
    expect(() => validateWorkflow(wf)).toThrow(/bound to a queue/);
  });

  it("rejects transition to unknown step", () => {
    const wf = make({
      steps: { a: { name: "a", queue: "q", handler: h, onSuccess: "ghost" } },
    });
    expect(() => validateWorkflow(wf)).toThrow(/unknown step "ghost"/);
  });

  it("rejects self-transition", () => {
    const wf = make({
      steps: { a: { name: "a", queue: "q", handler: h, onSuccess: "a" } },
    });
    expect(() => validateWorkflow(wf)).toThrow(/transitions to itself/);
  });

  it("detects cycles", () => {
    const wf = make({
      steps: {
        a: { name: "a", queue: "q", handler: h, onSuccess: "b" },
        b: { name: "b", queue: "q", handler: h, onSuccess: "c" },
        c: { name: "c", queue: "q", handler: h, onSuccess: "a" },
      },
    });
    expect(() => validateWorkflow(wf)).toThrow(/cycle detected/);
  });

  it("detects unreachable steps", () => {
    const wf = make({
      steps: {
        a: { name: "a", queue: "q", handler: h },
        b: { name: "b", queue: "q", handler: h },
      },
    });
    expect(() => validateWorkflow(wf)).toThrow(/unreachable/);
  });

  it("skips reachability check when dynamic resolvers are present", () => {
    const wf = make({
      steps: {
        a: { name: "a", queue: "q", handler: h, onSuccess: () => "b" },
        b: { name: "b", queue: "q", handler: h },
      },
    });
    expect(() => validateWorkflow(wf)).not.toThrow();
  });

  it("rejects invalid retry policy", () => {
    const wf = make({
      steps: {
        a: {
          name: "a",
          queue: "q",
          handler: h,
          retry: { attempts: 0 },
        },
      },
    });
    expect(() => validateWorkflow(wf)).toThrow(/retry.attempts must be a positive integer/);
  });

  it("rejects exponential backoff with max < delay", () => {
    const wf = make({
      steps: {
        a: {
          name: "a",
          queue: "q",
          handler: h,
          retry: { attempts: 3, backoff: { type: "exponential", delay: 1000, max: 500 } },
        },
      },
    });
    expect(() => validateWorkflow(wf)).toThrow(/max must be >= delay/);
  });

  it("collects multiple issues at once", () => {
    const wf = make({
      entry: "x",
      steps: {
        a: { name: "a", queue: "", handler: h, onSuccess: "ghost" },
      },
    });
    try {
      validateWorkflow(wf);
      throw new Error("expected to throw");
    } catch (e) {
      const err = e as WorkflowValidationError;
      expect(err.issues.length).toBeGreaterThanOrEqual(3);
    }
  });
});
