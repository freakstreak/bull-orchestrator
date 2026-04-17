# Scheduling (cron + interval)

The orchestrator can trigger workflows on a schedule using BullMQ's
`JobScheduler` feature under the hood. Schedules are persisted in Redis
and survive process restarts.

## Cron

```ts
await orch.schedule({
  scheduleId: "nightly-recon",    // stable id; re-using upserts
  workflow: "reconcile-orders",   // must be registered
  cron: "0 3 * * *",              // 5 or 6 field cron, ex: every day 03:00
  tz: "America/New_York",         // optional IANA timezone
  input: { mode: "full" },        // passed to orchestrator.start()
});
```

Cron patterns are sanity-checked (field count) up front; the full
expression is validated by BullMQ at runtime.

## Fixed interval

```ts
await orch.schedule({
  scheduleId: "heartbeat",
  workflow: "ping",
  every: 60_000,   // milliseconds
  limit: 100,      // optional cap on total firings
});
```

Exactly one of `cron` or `every` must be supplied.

## Removing a schedule

```ts
const removed = await orch.unschedule("nightly-recon");
// true  => schedule was removed
// false => no such schedule
```

## Listing schedules

```ts
const schedules = await orch.listSchedules();
// [ { key: "nightly-recon", name: "trigger:reconcile-orders", pattern: "0 3 * * *" }, ... ]
```

## Under the hood

A dedicated internal queue (`<prefix>__schedules`) holds every schedule
trigger; a single worker on that queue catches each trigger and calls
`orchestrator.start(workflow, input)` to spawn a fresh run with a new
`runId`. This means each scheduled firing gets its own independent run
state — historical runs aren't overwritten.

Scheduler resources are lazily created on the first `schedule()` call,
so users who never schedule anything pay no additional connection cost.
