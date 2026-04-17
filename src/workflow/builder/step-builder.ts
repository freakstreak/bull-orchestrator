import type {
  RollbackHandler,
  StepDefinition,
  StepHandler,
  Transition,
} from "../types";
import type { StepOptions, WorkflowBuilder } from "./workflow-builder";

/**
 * Sub-builder returned by `WorkflowBuilder.step(...)`. Exposes the chaining
 * methods that apply to the most-recently declared step (`onSuccess`,
 * `onFailure`, `rollback`) while transparently delegating `step`, `entry`,
 * and `build` back to the parent workflow builder so the DSL reads fluently
 * top-to-bottom.
 */
export class StepBuilder {
  constructor(
    private readonly parent: WorkflowBuilder,
    private readonly def: StepDefinition,
  ) {}

  onSuccess(next: Transition): this {
    this.def.onSuccess = next;
    return this;
  }

  onFailure(next: Transition): this {
    this.def.onFailure = next;
    return this;
  }

  /** Attach a compensation handler invoked during rollback. */
  rollback(handler: RollbackHandler): this {
    this.def.rollback = handler;
    return this;
  }

  // Delegation back to the parent builder ---------------------------------

  step(name: string, opts: StepOptions, handler: StepHandler): StepBuilder {
    return this.parent.step(name, opts, handler);
  }

  entry(name: string): WorkflowBuilder {
    return this.parent.entry(name);
  }

  build() {
    return this.parent.build();
  }
}
