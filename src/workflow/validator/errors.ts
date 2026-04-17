/**
 * Thrown when a workflow definition fails graph validation. Aggregates
 * every issue discovered so users can fix all problems in one pass.
 */
export class WorkflowValidationError extends Error {
  constructor(
    public readonly workflow: string,
    public readonly issues: string[],
  ) {
    super(
      `Workflow "${workflow}" is invalid:\n` +
        issues.map((i) => `  - ${i}`).join("\n"),
    );
    this.name = "WorkflowValidationError";
  }
}
