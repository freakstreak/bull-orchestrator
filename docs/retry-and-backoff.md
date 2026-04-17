# Retry and backoff

Retries are configured per step via the `retry` option. The orchestrator
converts the policy into BullMQ `JobsOptions` and wires a single custom
backoff strategy per worker so fixed, exponential, and custom delays are
all handled uniformly.

## Retry policy shape

```ts
interface RetryPolicy {
  attempts: number;          // total attempts including the first (3 = 1 run + 2 retries)
  backoff?: BackoffStrategy; // how long to wait between attempts
}
```

## Backoff strategies

### Fixed

```ts
retry: { attempts: 5, backoff: { type: "fixed", delay: 1_000 } }
```

Every retry waits `delay` ms.

### Exponential

```ts
retry: {
  attempts: 6,
  backoff: { type: "exponential", delay: 500, max: 30_000 },
}
```

Delay for the Nth retry is `delay * 2^(N-1)`, optionally capped at
`max`. BullMQ's built-in exponential doesn't support capping — this
library adds it via a custom backoff hook on every worker.

| Attempts made | Delay (delay=500, max=30000) |
| ------------- | ---------------------------- |
| 1             | 500 ms                       |
| 2             | 1000 ms                      |
| 3             | 2000 ms                      |
| 4             | 4000 ms                      |
| 5             | 8000 ms                      |
| 6             | 16000 ms                     |
| 7             | 30000 ms (capped)            |

### Custom

```ts
retry: {
  attempts: 4,
  backoff: {
    type: "custom",
    compute: (attemptsMade, err) => {
      if (err?.message.includes("rate limit")) return 60_000;
      return Math.min(attemptsMade * 200, 5_000);
    },
  },
}
```

`compute` receives the number of attempts already made (1-indexed after
each failure) and the error from the last attempt. Return the delay in
ms. Negative returns are clamped to 0.

## What counts as a failure?

Anything that causes the step handler to reject / throw. BullMQ retries
the job up to `attempts` times with the computed backoff between each
attempt. Only once attempts are exhausted does:

1. `onFailure` run (if defined), OR
2. rollback run (if any prior step declared `.rollback(...)`), OR
3. the run transition to `failed`.

## Detecting attempt number in the handler

```ts
.step("flaky", { queue: "q", retry: { attempts: 3, backoff: { type: "fixed", delay: 100 } } },
  async (ctx) => {
    console.log(`attempt ${ctx.attempt}`); // 1, 2, 3
    ...
  },
)
```

## Advanced: raw BullMQ options

```ts
.step("x", {
  queue: "q",
  retry: { attempts: 3 },
  jobOptions: { priority: 5, removeOnComplete: 100 },
}, handler)
```

Values in `jobOptions` are merged *after* the retry-derived options and
therefore win in case of overlap.
