# Run state

Every workflow run is persisted as a single JSON document under
`<stateKeyPrefix><runId>` (default prefix: `bo:run:`).

## Shape

```ts
interface WorkflowRunState {
  runId: string;
  workflow: string;
  status:
    | "running"
    | "completed"
    | "failed"
    | "rolled_back"
    | "rollback_failed";
  input: unknown;                      // input passed to Orchestrator.start()
  currentStep: string | null;          // null on terminal states
  results: Record<string, unknown>;    // step -> handler return value
  completedSteps: string[];            // order matters (used for reverse rollback)
  rollbacks: Record<string, {          // populated if a rollback ran
    status: "succeeded" | "failed";
    error?: string;
  }>;
  error?: { step: string; message: string };
  createdAt: number;
  updatedAt: number;
}
```

## Terminal states

| Status             | Meaning                                                                  |
| ------------------ | ------------------------------------------------------------------------ |
| `completed`        | Every active branch finished successfully.                               |
| `failed`           | A step failed; either `onFailure` handled it, or no rollback was needed. |
| `rolled_back`      | A step failed, no `onFailure`, every rollback handler succeeded.          |
| `rollback_failed`  | A step failed; at least one rollback handler itself threw.                |

## Using the store directly

```ts
import { WorkflowStateStore, redisConnection } from "bull-orchestrator";

const store = new WorkflowStateStore({ connection: redisConnection });

const state = await store.get(runId);
await store.delete(runId);
await store.close();
```

The orchestrator exposes its own store as `orch.state` — prefer that to
avoid opening duplicate Redis connections.

## Inspecting from the shell

```bash
redis-cli GET "bo:run:<runId>" | jq
redis-cli KEYS "bo:run:*"  # list all runs (avoid on large prod Redis)
```

## Key prefix

Change the prefix via `stateKeyPrefix` on the orchestrator:

```ts
new Orchestrator({ connection, stateKeyPrefix: "myapp:run:" });
```
