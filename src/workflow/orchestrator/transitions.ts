import type { StepContext, Transition } from "../types";
import { staticTargets } from "../validator";

/**
 * Resolve a {@link Transition} into a concrete list of next step names.
 * Dynamic resolvers that return `null` / `undefined` terminate the branch.
 */
export function resolveTransition(
  transition: Transition | undefined,
  payload: unknown,
  ctx: StepContext,
): string[] {
  if (!transition) return [];
  if (typeof transition === "function") {
    const r = transition(payload, ctx);
    return r ? [r] : [];
  }
  return staticTargets(transition);
}
