import type { JobsOptions } from "bullmq";
import type {
  RetryPolicy,
  StepDefinition,
  StepHandler,
  WorkflowDefinition,
} from "../types";
import { validateWorkflow } from "../validator";
import { StepBuilder } from "./step-builder";

export interface StepOptions {
  /** Queue this step binds to. A single worker will be shared by all steps bound to the same queue. */
  queue: string;
  /** Retry policy (attempts + optional backoff). Honoured by BullMQ. */
  retry?: RetryPolicy;
  /** Raw BullMQ JobsOptions escape hatch (merged over retry-derived options). */
  jobOptions?: JobsOptions;
}

/**
 * Fluent DSL builder for declaring workflows.
 *
 * @example
 *   const wf = defineWorkflow("order")
 *     .step("validate", { queue: "validation" }, validateFn)
 *       .onSuccess("charge")
 *       .onFailure("notify")
 *     .step("charge", {
 *       queue: "payments",
 *       retry: { attempts: 3, backoff: { type: "exponential", delay: 500 } },
 *     }, chargeFn)
 *       .rollback(refundFn)
 *       .onSuccess("ship")
 *     .step("ship", { queue: "shipping" }, shipFn)
 *     .step("notify", { queue: "notifications" }, notifyFn)
 *     .entry("validate")
 *     .build();
 */
export class WorkflowBuilder {
  private readonly steps: Record<string, StepDefinition> = {};
  private entryStep?: string;

  constructor(private readonly name: string) {}

  step(name: string, opts: StepOptions, handler: StepHandler): StepBuilder {
    if (this.steps[name]) {
      throw new Error(`Workflow "${this.name}": step "${name}" is already defined`);
    }
    const def: StepDefinition = {
      name,
      queue: opts.queue,
      handler,
      retry: opts.retry,
      jobOptions: opts.jobOptions,
    };
    this.steps[name] = def;
    // First declared step becomes the default entry unless overridden.
    if (!this.entryStep) this.entryStep = name;
    return new StepBuilder(this, def);
  }

  entry(name: string): this {
    this.entryStep = name;
    return this;
  }

  build(): WorkflowDefinition {
    const def: WorkflowDefinition = {
      name: this.name,
      entry: this.entryStep ?? "",
      steps: this.steps,
    };
    validateWorkflow(def);
    return def;
  }
}

export function defineWorkflow(name: string): WorkflowBuilder {
  return new WorkflowBuilder(name);
}
