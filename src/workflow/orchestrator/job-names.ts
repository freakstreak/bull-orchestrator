/**
 * Job names encode `<workflow>:<step>` so a single worker per queue can
 * route incoming jobs to the correct step handler even when several steps
 * (from one or more workflows) share the same queue.
 */
export function buildJobName(workflow: string, step: string): string {
  return `${workflow}:${step}`;
}

export function parseJobName(name: string): { workflow: string; step: string } {
  const idx = name.indexOf(":");
  if (idx === -1) return { workflow: name, step: "" };
  return { workflow: name.slice(0, idx), step: name.slice(idx + 1) };
}
