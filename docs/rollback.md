# Rollback (compensation)

`bull-orchestrator` implements the saga pattern: any step may register a
compensation handler via `.rollback(...)`. When a later step ultimately
fails (all retries exhausted, no `onFailure` branch), the orchestrator
walks every successfully completed step in **reverse order** and invokes
its rollback handler.

## Declaring a compensation

```ts
.step("reserve-stock", { queue: "inventory" }, async (ctx) => {
  return reserveStock(ctx.input);
})
  .rollback(async (ctx) => {
    await releaseStock(ctx.originalResult);
  })
```

## Rollback context

```ts
interface RollbackContext<TInput> extends StepContext<TInput> {
  originalResult: unknown; // what this step's handler returned
  error: Error;            // the error that triggered rollback
  failedStep: string;      // which step's failure triggered it
}
```

## Triggering behaviour

A step's final failure triggers rollback when:

1. `step.retry.attempts` has been exhausted, AND
2. the step does NOT declare an `onFailure` transition, AND
3. at least one previously completed step declared `.rollback(...)`.

If `onFailure` is defined, the user has explicitly taken over error
handling — automatic rollback is skipped. If no completed step has a
rollback handler, the run is simply marked `failed`.

## Execution semantics

- Handlers run sequentially, newest-completed first.
- A rollback handler that throws is recorded as failed but does NOT stop
  the chain — every remaining handler still runs (best-effort unwind).
- Final run status:
  - `rolled_back` — every rollback handler (that existed) succeeded
  - `rollback_failed` — at least one rollback handler threw

## Inspecting the outcome

```ts
const final = await orch.waitForRun(runId);

if (final.status === "rolled_back" || final.status === "rollback_failed") {
  console.log(final.error);      // { step, message }
  console.log(final.rollbacks);  // { stepName: { status, error? } }
}
```

## Worked example (saga)

```ts
defineWorkflow("order")
  .step("reserve", { queue: "inv" }, reserveStock)
    .rollback(releaseStock)
    .onSuccess("charge")
  .step("charge", { queue: "pay" }, chargeCard)
    .rollback(refundCard)
    .onSuccess("ship")
  .step("ship", { queue: "ship" }, shipPackage)
  .build();
```

If `ship` fails after retries are exhausted:

1. `refundCard` runs (compensating `charge`)
2. `releaseStock` runs (compensating `reserve`)
3. Run status → `rolled_back`
