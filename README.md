# bull-orchestrator

A declarative, DSL-style workflow engine on top of [BullMQ](https://docs.bullmq.io/)
and Redis. Define multi-step workflows, bind each named step to its own
BullMQ queue, configure retries and backoff, register compensations for
saga-style rollback, and schedule recurring runs with cron expressions.

## Features

- **Fluent DSL** for declaring workflows: `defineWorkflow().step(...).onSuccess(...)...build()`
- **Graph validation** at `build()` time: missing transitions, cycles, unreachable steps, invalid retry policies
- **Per-step queue binding** — one BullMQ `Queue` + `Worker` per distinct queue name, shared across steps and workflows
- **Redis-backed run state** — every run is a single JSON document inspectable via `redis-cli`
- **Retries with pluggable backoff** — fixed, exponential (with optional `max` cap), or a user-supplied compute function
- **Rollback / compensation** — define `.rollback(...)` per step; runs in reverse completion order when a later step fails without an `onFailure` branch
- **Cron & interval scheduling** — `orchestrator.schedule({ cron: "0 * * * *" })` or `{ every: 60_000 }`
- **Fan-out + dynamic transitions** — static lists (`["a","b"]`) or resolver functions (`(result, ctx) => "next"`)
- **Extensive test coverage** (61 tests, >90% statements / ~95% lines)

## Quick start

```ts
import { defineWorkflow, Orchestrator, redisConnection } from "bull-orchestrator";

const wf = defineWorkflow("order")
  .step("reserve", { queue: "inventory" }, async (ctx) => reserve(ctx.input))
    .rollback(async (ctx) => releaseReservation(ctx.originalResult))
    .onSuccess("charge")

  .step("charge", {
    queue: "payments",
    retry: {
      attempts: 4,
      backoff: { type: "exponential", delay: 500, max: 10_000 },
    },
  }, async (ctx) => charge(ctx.input, ctx.results["reserve"]))
    .rollback(async (ctx) => refund(ctx.originalResult))
    .onSuccess("ship")

  .step("ship", { queue: "shipping" }, async (ctx) => ship(ctx.input))
  .build();

const orch = new Orchestrator({ connection: redisConnection }).register(wf);

// One-shot run
const runId = await orch.start("order", { orderId: 42 });
const final = await orch.waitForRun(runId);
console.log(final.status, final.results);

// Or recurring via cron
await orch.schedule({
  scheduleId: "nightly-recon",
  workflow: "order",
  cron: "0 3 * * *",          // every night at 3am
  input: { mode: "reconcile" },
});

await orch.close();
```

## Documentation

- [`docs/getting-started.md`](docs/getting-started.md) — install, Redis setup, first workflow
- [`docs/workflow-definition.md`](docs/workflow-definition.md) — DSL reference, transitions, validation
- [`docs/retry-and-backoff.md`](docs/retry-and-backoff.md) — retry policies and backoff strategies
- [`docs/rollback.md`](docs/rollback.md) — compensation / saga semantics
- [`docs/scheduling.md`](docs/scheduling.md) — cron + interval scheduling
- [`docs/state.md`](docs/state.md) — run-state shape and Redis layout
- [`docs/api.md`](docs/api.md) — exported API reference

## Repository layout

```
src/
  config.ts           Redis connection defaults
  logger.ts           Pluggable logger shim
  index.ts            Public re-exports
  workflow/
    types/            Public types: step, workflow, context, run, retry, schedule, job
    builder/          Fluent DSL (workflow + step builders)
    validator/        Graph validation + errors
    state/            Redis-backed WorkflowStateStore
    retry/            Backoff strategies + retry policy -> BullMQ mapping
    rollback/         RollbackExecutor (reverse-order compensation)
    scheduler/        BullMQ JobScheduler wrapper + cron validation
    orchestrator/     Orchestrator + job-name + transition helpers
test/                 13 test suites (unit + integration)
docs/                 Usage documentation
```

## Scripts

```bash
npm test                 # run full suite (needs Redis)
npm run test:coverage    # run tests with coverage report
npm run test:unit        # pure-unit tests only (no Redis needed)
npm run typecheck        # tsc --noEmit
npm run build            # compile to dist/
```

## Requirements

- Node.js 18+
- Redis (local `redis-server` or any Redis-compatible service). Configure via
  `REDIS_HOST` / `REDIS_PORT` environment variables.
