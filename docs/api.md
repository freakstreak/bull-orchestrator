# API reference

All symbols are re-exported from the package root:

```ts
import { ... } from "bull-orchestrator";
```

## DSL

### `defineWorkflow(name: string): WorkflowBuilder`

Returns a new fluent workflow builder.

### `WorkflowBuilder`

| Method                                            | Returns           |
| ------------------------------------------------- | ----------------- |
| `step(name, opts, handler)`                       | `StepBuilder`     |
| `entry(name)`                                     | `WorkflowBuilder` |
| `build()`                                         | `WorkflowDefinition` (validated) |

### `StepBuilder`

| Method                                            | Returns           |
| ------------------------------------------------- | ----------------- |
| `onSuccess(transition)`                           | `StepBuilder`     |
| `onFailure(transition)`                           | `StepBuilder`     |
| `rollback(handler)`                               | `StepBuilder`     |
| `step(name, opts, handler)`                       | `StepBuilder` (parent) |
| `entry(name)`                                     | `WorkflowBuilder` |
| `build()`                                         | `WorkflowDefinition` |

### `StepOptions`

```ts
interface StepOptions {
  queue: string;
  retry?: RetryPolicy;
  jobOptions?: JobsOptions; // raw BullMQ options (merged over retry output)
}
```

### `Transition`

```ts
type Transition = string | string[] | TransitionResolver;
type TransitionResolver = (result: unknown, ctx: StepContext) => string | null | undefined;
```

## Orchestrator

### `new Orchestrator(opts: OrchestratorOptions)`

```ts
interface OrchestratorOptions {
  connection: RedisOptions;
  queuePrefix?: string;    // default: "bo."
  stateKeyPrefix?: string; // default: "bo:run:"
  workerOptions?: Omit<WorkerOptions, "connection" | "settings">;
}
```

| Method                                                         | Notes                                             |
| -------------------------------------------------------------- | ------------------------------------------------- |
| `register(def: WorkflowDefinition): this`                      | Wires up queues + workers for the workflow.       |
| `start(workflow: string, input?: unknown): Promise<string>`    | Returns `runId`.                                  |
| `waitForRun(runId: string): Promise<WorkflowRunState>`         | Resolves on terminal state.                       |
| `schedule(spec: ScheduleSpec): Promise<void>`                  | See [scheduling](scheduling.md).                  |
| `unschedule(id: string): Promise<boolean>`                     |                                                   |
| `listSchedules(): Promise<Array<{ key; name?; pattern? }>>`    |                                                   |
| `state: WorkflowStateStore`                                    | Direct access to run state.                       |
| `rollbackExecutor: RollbackExecutor`                           | Expose for advanced use cases.                    |
| `close(): Promise<void>`                                       | Close queues, workers, scheduler, Redis.          |

## Retry

```ts
interface RetryPolicy { attempts: number; backoff?: BackoffStrategy; }

type BackoffStrategy =
  | { type: "fixed"; delay: number }
  | { type: "exponential"; delay: number; max?: number }
  | { type: "custom"; compute: (attemptsMade: number, err?: Error) => number };

function computeBackoffDelay(s: BackoffStrategy, attemptsMade: number, err?: Error): number;
function toBullMQJobOptions(policy?: RetryPolicy): JobsOptions;
function mergeJobOptions(policy?: RetryPolicy, overrides?: JobsOptions): JobsOptions;
```

## Rollback

```ts
interface RollbackContext extends StepContext {
  originalResult: unknown;
  error: Error;
  failedStep: string;
}

class RollbackExecutor {
  constructor(state: WorkflowStateStore);
  execute(run: WorkflowRunState, workflow: WorkflowDefinition,
          trigger: { failedStep: string; error: Error }): Promise<WorkflowRunState>;
}
```

## Scheduler

```ts
interface ScheduleSpec {
  scheduleId: string;
  workflow: string;
  cron?: string;         // mutually exclusive with `every`
  every?: number;        // milliseconds
  tz?: string;
  limit?: number;
  input?: unknown;
}

function validateCronPattern(pattern: string): void;
```

## Validator

```ts
function validateWorkflow(def: WorkflowDefinition): void; // throws on error
class WorkflowValidationError extends Error {
  workflow: string;
  issues: string[];
}
```

## State store

```ts
class WorkflowStateStore {
  constructor(opts: { connection: RedisOptions | Redis; keyPrefix?: string });

  create(state: WorkflowRunState): Promise<void>;
  get(runId: string): Promise<WorkflowRunState | null>;
  update(runId: string, mutator: (s: WorkflowRunState) => void): Promise<WorkflowRunState>;
  recordResult(runId: string, step: string, result: unknown): Promise<WorkflowRunState>;
  setCurrentStep(runId: string, step: string | null): Promise<WorkflowRunState>;
  setStatus(runId: string, status: WorkflowRunStatus, error?: { step: string; message: string }): Promise<WorkflowRunState>;
  delete(runId: string): Promise<void>;
  close(): Promise<void>;
}
```
