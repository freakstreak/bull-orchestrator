import type { StepDefinition } from "./step";

export interface WorkflowDefinition {
  name: string;
  entry: string;
  steps: Record<string, StepDefinition>;
}
