# Workflow definition

Workflows are declared with the fluent `defineWorkflow(name)` DSL. Steps
are added one at a time; each `.step(...)` call returns a sub-builder
that exposes `.onSuccess`, `.onFailure`, `.rollback` chaining, plus the
same top-level `.step`, `.entry`, and `.build` methods so the declaration
reads top-to-bottom.

```ts
const wf = defineWorkflow("order")
  .step("validate", { queue: "validation" }, validateHandler)
    .onSuccess("charge")
    .onFailure("notify")
  .step("charge", { queue: "payments" }, chargeHandler)
    .rollback(refundHandler)
    .onSuccess("ship")
  .step("ship", { queue: "shipping" }, shipHandler)
  .step("notify", { queue: "notifications" }, notifyHandler)
  .entry("validate")
  .build();
```

## Step options

```ts
.step(name, { queue, retry?, jobOptions? }, handler)
```

| Field        | Type                              | Notes                                                        |
| ------------ | --------------------------------- | ------------------------------------------------------------ |
| `queue`      | `string`                          | BullMQ queue name this step binds to. Required.              |
| `retry`      | `RetryPolicy`                     | See [retry docs](retry-and-backoff.md).                      |
| `jobOptions` | BullMQ `JobsOptions`              | Escape hatch. Merged *over* retry-derived options.           |

## Handler signature

```ts
type StepHandler<TInput = unknown, TResult = unknown> =
  (ctx: StepContext<TInput>) => Promise<TResult> | TResult;

interface StepContext<TInput> {
  runId: string;
  workflow: string;
  step: string;
  input: TInput;                 // input to the whole run
  previous: unknown;             // result of the step that transitioned into this one
  results: Record<string, unknown>; // map of every completed step's result
  attempt: number;               // 1-indexed attempt number
}
```

## Transitions

Three transition shapes are supported for both `onSuccess` and `onFailure`:

```ts
.onSuccess("next-step")                              // single static target
.onSuccess(["notify", "log", "archive"])             // fan-out to multiple
.onSuccess((result, ctx) => result.ok ? "ship" : "alert") // dynamic resolver
```

Dynamic resolvers returning `null` / `undefined` terminate the branch
(the run is marked `completed` if no other branches are active).

## Entry step

The first `.step(...)` call is the default entry step. Override with
`.entry("some-step")` before `.build()`.

## Validation

`.build()` throws `WorkflowValidationError` listing every issue:

- missing workflow name / entry / steps
- unknown transition targets
- self-transitions
- cycles in the static graph
- unreachable steps (when no dynamic resolvers are present)
- invalid retry policies (non-positive attempts, negative delay, `max < delay`)
- invalid rollback (non-function)

## Shared queues

Multiple steps — even across workflows — may share a queue. The
orchestrator routes jobs via `<workflow>:<step>` in the job name, so a
single worker process handles all of them.
