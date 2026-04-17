import type { StepDefinition, Transition, WorkflowDefinition } from "../types";
import { WorkflowValidationError } from "./errors";

/** Return the statically-known target step names from a transition. */
export function staticTargets(t: Transition | undefined): string[] {
  if (!t) return [];
  if (typeof t === "string") return [t];
  if (Array.isArray(t)) return t;
  // Dynamic resolver – can't be inspected statically.
  return [];
}

function edgesOf(step: StepDefinition): string[] {
  return [...staticTargets(step.onSuccess), ...staticTargets(step.onFailure)];
}

/**
 * Validate a workflow definition. Throws {@link WorkflowValidationError}
 * listing every problem found (does not short-circuit on the first issue).
 *
 * Rules enforced:
 *   - workflow name + entry are required
 *   - every step has a non-empty name, queue, and handler
 *   - retry.attempts, when provided, must be a positive integer
 *   - every static transition references an existing step
 *   - no step statically transitions to itself
 *   - the static graph is acyclic
 *   - every step is reachable from the entry (skipped when any step uses
 *     a dynamic resolver, since reachability then can't be proven)
 */
export function validateWorkflow(def: WorkflowDefinition): void {
  const issues: string[] = [];
  const stepNames = Object.keys(def.steps);

  if (!def.name) issues.push("workflow name is required");
  if (stepNames.length === 0) issues.push("workflow must define at least one step");

  if (!def.entry) {
    issues.push("workflow entry step is required");
  } else if (!def.steps[def.entry]) {
    issues.push(`entry step "${def.entry}" is not defined`);
  }

  for (const name of stepNames) {
    const step = def.steps[name];
    if (!step.name) issues.push(`step "${name}" is missing a name`);
    if (step.name !== name)
      issues.push(`step key "${name}" does not match step.name "${step.name}"`);
    if (!step.queue) issues.push(`step "${name}" must be bound to a queue`);
    if (typeof step.handler !== "function")
      issues.push(`step "${name}" must define a handler function`);
    if (step.rollback !== undefined && typeof step.rollback !== "function")
      issues.push(`step "${name}" rollback must be a function`);
    if (step.retry) {
      if (!Number.isInteger(step.retry.attempts) || step.retry.attempts < 1)
        issues.push(`step "${name}" retry.attempts must be a positive integer`);
      if (step.retry.backoff) {
        const b = step.retry.backoff;
        if (b.type === "fixed" || b.type === "exponential") {
          if (typeof b.delay !== "number" || b.delay < 0)
            issues.push(`step "${name}" backoff.delay must be >= 0`);
        }
        if (b.type === "exponential" && b.max !== undefined && b.max < b.delay)
          issues.push(`step "${name}" exponential backoff.max must be >= delay`);
        if (b.type === "custom" && typeof b.compute !== "function")
          issues.push(`step "${name}" custom backoff.compute must be a function`);
      }
    }

    for (const target of edgesOf(step)) {
      if (!def.steps[target])
        issues.push(`step "${name}" transitions to unknown step "${target}"`);
      if (target === name)
        issues.push(`step "${name}" transitions to itself`);
    }
  }

  // Cycle detection via DFS on static edges only.
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color: Record<string, number> = {};
  for (const n of stepNames) color[n] = WHITE;

  const dfs = (n: string, path: string[]): void => {
    color[n] = GRAY;
    for (const next of edgesOf(def.steps[n])) {
      if (!def.steps[next]) continue;
      if (color[next] === GRAY) {
        issues.push(`cycle detected: ${[...path, n, next].join(" -> ")}`);
      } else if (color[next] === WHITE) {
        dfs(next, [...path, n]);
      }
    }
    color[n] = BLACK;
  };
  for (const n of stepNames) if (color[n] === WHITE) dfs(n, []);

  // Reachability check (skipped when dynamic resolvers are present).
  const hasDynamicResolver = stepNames.some((n) => {
    const s = def.steps[n];
    return typeof s.onSuccess === "function" || typeof s.onFailure === "function";
  });

  if (def.entry && def.steps[def.entry] && !hasDynamicResolver) {
    const reachable = new Set<string>();
    const stack = [def.entry];
    while (stack.length) {
      const cur = stack.pop()!;
      if (reachable.has(cur)) continue;
      reachable.add(cur);
      for (const next of edgesOf(def.steps[cur])) {
        if (def.steps[next]) stack.push(next);
      }
    }
    for (const n of stepNames) {
      if (!reachable.has(n)) {
        issues.push(`step "${n}" is unreachable from entry "${def.entry}"`);
      }
    }
  }

  if (issues.length > 0) {
    throw new WorkflowValidationError(def.name, issues);
  }
}
