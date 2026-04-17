# Getting started

## Install

```bash
npm install bull-orchestrator bullmq ioredis
```

(`bullmq` and `ioredis` are peer dependencies in spirit — both ship
transitively, but you'll likely want direct control over versions.)

## Redis

The library needs Redis. The defaults in `src/config.ts` read
`REDIS_HOST` / `REDIS_PORT` (falling back to `localhost:6379`). You can
also pass any `ioredis` `RedisOptions` object directly to the
`Orchestrator`.

```bash
# in a separate terminal
redis-server
```

## Define your first workflow

```ts
import { defineWorkflow, Orchestrator, redisConnection } from "bull-orchestrator";

const wf = defineWorkflow("greeting")
  .step("hello", { queue: "greet" }, async (ctx) => {
    return `Hello, ${(ctx.input as { name: string }).name}!`;
  })
    .onSuccess("shout")
  .step("shout", { queue: "greet" }, async (ctx) => {
    return String(ctx.previous).toUpperCase();
  })
  .build();
```

`.build()` runs graph validation. If anything is wrong (missing
transition target, cycle, unreachable step, invalid retry policy, …) it
throws `WorkflowValidationError` with every issue listed.

## Register and run

```ts
const orch = new Orchestrator({ connection: redisConnection });
orch.register(wf);

const runId = await orch.start("greeting", { name: "world" });
const final = await orch.waitForRun(runId);

console.log(final.status);           // "completed"
console.log(final.results["shout"]); // "HELLO, WORLD!"

await orch.close();
```

## Inspect state

The full run state is a single JSON document at
`<stateKeyPrefix><runId>` (default prefix `bo:run:`):

```bash
redis-cli GET "bo:run:<runId>" | jq
```

See [`state.md`](state.md) for the full shape.

## Next

- [Workflow definition & transitions](workflow-definition.md)
- [Retry and backoff](retry-and-backoff.md)
- [Rollback / compensation](rollback.md)
- [Cron & interval scheduling](scheduling.md)
