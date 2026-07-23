# Cron Task and Run Management Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates the application-scoped
Cron task/run catalogs, changes the Cron Settings section, or composes N02 Prompt
handoff into Workbench.

N01 is Mock-first, session-only, deterministic, and configuration-only. It adds
no host scheduler, JavaScript timer, shell process, network request, model call,
durable storage, database, or Tauri/Rust/IPC Cron command. N02 extends the same
store family with accepted in-memory run transactions, bounded log/result/failure
records, finite-run consumption, retry, and Prompt handoff while preserving the
no-host/no-network/no-model boundary and leaving the N01 task projection typed.

## 2. Signatures

```typescript
type CronTaskKind = 'bash' | 'http' | 'prompt';
type CronHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface CronTaskCapabilities {
  adapter: 'mock-scenario';
  persistence: 'session-only';
  scheduler: 'simulated';
  mutations: 'simulated';
  hostExecution: 'disabled';
  networkAccess: 'disabled';
  modelExecution: 'disabled';
  logs: 'simulated';
  results: 'simulated';
  promptHandoff: 'simulated';
}

type CronTaskAction =
  | { kind: 'bash'; script: string; workingDirectory: string | null }
  | { kind: 'http'; method: CronHttpMethod; url: string;
      headers: { name: string; value: string }[]; body: string | null }
  | { kind: 'prompt'; prompt: string; workingDirectory: string | null };

interface CronTaskDraft {
  name: string;
  description: string | null;
  cronExpression: string;
  remainingRuns: number | null;
  action: CronTaskAction;
}

interface CronTask extends CronTaskDraft {
  id: string;
  revision: number;
  enabled: boolean;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface CronTaskSnapshot {
  catalogRevision: number;
  capabilities: CronTaskCapabilities;
  tasks: CronTask[];
}

interface CronTaskService {
  load(): Promise<CronTaskSnapshot>;
  create(input: CronTaskCreateInput): Promise<CronTaskMutationResult>;
  update(input: CronTaskUpdateInput): Promise<CronTaskMutationResult>;
  delete(input: CronTaskDeleteInput): Promise<CronTaskMutationResult>;
  enable(input: CronTaskEnableInput): Promise<CronTaskMutationResult>;
  disable(input: CronTaskDisableInput): Promise<CronTaskMutationResult>;
  reset(): void;
}

type CronRunStatus = 'succeeded' | 'failed';
type CronRunTrigger = 'manual' | 'retry';

interface CronRunLog {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

interface CronRun {
  id: string;
  taskId: string;
  taskRevision: number;
  attempt: number;
  trigger: CronRunTrigger;
  retryOf: string | null;
  status: CronRunStatus;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  logs: CronRunLog[];
  result: { kind: 'bash' | 'http' | 'prompt'; summary: string } | null;
  failure: { code: 'SIMULATED_HTTP_FAILURE'; message: string; retryable: boolean } | null;
  handoff: { workspacePath: string; conversationId: string; messageId: string; acceptedAt: string } | null;
}

interface CronRunSnapshot {
  historyRevision: number;
  capabilities: {
    adapter: 'mock-scenario';
    persistence: 'session-only';
    execution: 'simulated';
    logs: 'simulated';
    results: 'simulated';
    retry: 'simulated';
    promptHandoff: 'simulated';
    hostExecution: 'disabled';
    networkAccess: 'disabled';
    modelExecution: 'disabled';
  };
  filter: { taskId: string | null; status: CronRunStatus | null };
  runs: CronRun[];
}

interface CronRunService {
  load(taskId?: string | null, status?: CronRunStatus | null): Promise<CronRunSnapshot>;
  run(input: CronRunInput): Promise<CronRunMutationResult>;
  retry(input: CronRunRetryInput): Promise<CronRunMutationResult>;
  handoff(input: CronRunHandoffInput): Promise<CronRunHandoffResult>;
  reset(): void;
}

interface CronRunInput {
  action: 'run';
  taskId: string;
  expectedCatalogRevision: number;
  expectedTaskRevision: number;
  trigger: 'manual';
}

interface CronRunRetryInput extends Omit<CronRunInput, 'action' | 'trigger'> {
  action: 'retry';
  originalRunId: string;
  trigger: 'retry';
}

interface CronRunHandoffInput {
  action: 'handoff';
  runId: string;
  expectedHistoryRevision: number;
  workspacePath: string;
  conversationId: string | null;
}

interface CronRunMutationResult {
  action: 'run' | 'retry';
  run: CronRun;
  taskSnapshot: CronTaskSnapshot;
  history: CronRunSnapshot;
}

interface CronRunHandoffResult {
  run: CronRun;
  history: CronRunSnapshot;
  taskSnapshot: CronTaskSnapshot;
  workspacePath: string;
  conversationId: string;
  messageId: string;
}
```

Create carries `expectedCatalogRevision`, `enabled`, and a complete draft.
Update carries `taskId`, `expectedCatalogRevision`, `expectedTaskRevision`, and a
complete draft. Delete and enablement carry both expected revisions. Mutation
results echo `action`, `taskId`, and a detached complete snapshot.

## 3. Contracts

### Canonical ownership and composition

- `src/domain/cronTask.ts` owns the unions, bounds, normalization, validation,
  cloning, UTC schedule projection, input factories, and correspondence checks.
- `src/domain/cronTaskForm.ts` owns UI-neutral defaults and form-to-draft
  projection. JSX must not construct Cron action objects or option catalogs.
- `src/domain/cronTaskPresentation.ts` owns kind, method, status, schedule, and
  remaining-run labels.
- `src/domain/cronRun.ts` owns run status/trigger unions, bounded log/result/
  failure/handoff fields, filter/input factories, cloning, correspondence, and
  deterministic action-kind outcome projection. `src/domain/cronRunPresentation.ts`
  owns run status, trigger, result, and retry labels.
- `MockCronTaskStore` owns canonical records, membership/task revisions, locks,
  reset generation, and detached transaction results. N02 run transactions remain
  in this same store so task revision/remaining-run consumption and run insertion
  commit atomically. Each `createAppServices` composition creates a fresh store,
  `MockCronTaskService`, and `MockCronRunService`, including mixed or Tauri-mode
  composition because no real Cron adapter exists.
- `CronTaskController` and `CronRunController` validate service output and
  correspondence. `useCronTaskState` owns task projection epochs; the separate
  `useCronRunState` owns run-scope epochs, status filter, retained load error,
  pending/error state, content-free retry intent, and handoff receipt. The view
  owns authored create/edit fields only.

### Domain, schedule, and remaining runs

- Cron expressions are standard five-field expressions, normalized before input
  construction and parsed by `croner` behind the Cron domain wrapper.
- The wrapper always uses `mode: '5-part'`, `timezone: 'Etc/UTC'`, and `paused: true`.
  It may calculate one deterministic `nextRunAt` from an injected `Date`, but it
  never registers a timer or calls a host scheduler.
- `remainingRuns` is `null` for unlimited, a positive integer for authored finite
  runs, and `0` only for canonical exhausted fixtures. N01 never decrements it;
  N02 decrements exactly once for each accepted manual run or retry, including a
  committed simulated failure. The final accepted run canonicalizes the task to
  `remainingRuns: 0`, `enabled: false`, and `nextRunAt: null`. Validation, busy,
  reset, generation, and injected infrastructure failures roll back without a run
  record or consumption. Disabled or exhausted tasks cannot be run or enabled.
- Bash scripts/prompts, HTTP URLs/headers/body, and working directories are
  bounded by `CRON_TASK_BOUNDS`. HTTP header names are unique case-insensitively.

### Revisions, transactions, and runtime privacy

- Create/delete change `catalogRevision` exactly once. Update/enable/disable keep
  catalog membership and advance only the target task revision exactly once, so
  unrelated task IDs can mutate concurrently.
- Membership operations use one catalog lock; update/enable/disable/delete use a
  target lock. A reset increments the store generation, restores fixtures, and
  invalidates delayed transactions. Rollback restores the last canonical state.
- Every structurally valid service call logs exactly one operation-name-only event:
  `cronTask.load`, `cronTask.create`, `cronTask.update`, `cronTask.delete`,
  `cronTask.enable`, or `cronTask.disable`. Malformed input logs no event.
- Every structurally valid N02 run operation logs exactly one operation-name-only
  event: `cronRun.load`, `cronRun.run`, `cronRun.retry`, or `cronRun.handoff`.
  Malformed input logs no event. Run logs contain fixed Mock messages and
  timestamps only; generic errors, notifications, and retry descriptors contain
  no authored task payload.
- IDs, timestamps, delays, injected failures, reset generation, and events come
  only from `ScenarioRuntimeLike`. Events, errors, notifications, and generic
  retry descriptors never contain names, expressions, scripts, URLs, headers,
  bodies, prompts, or working directories. Create/update authored drafts remain
  component-local after failure; only content-free delete/enable/disable inputs
  may be retried.

### N02 run outcomes and Prompt handoff

- `beginRun` validates the current task and revisions, captures the store
  generation/target lock, and waits through `ScenarioRuntimeLike.delay`. Any
  infrastructure failure or reset mismatch rolls back task and history state.
- A Bash run commits `succeeded` with a bounded generic completion result. An HTTP
  run commits `failed` with code `SIMULATED_HTTP_FAILURE` and a retryable,
  endpoint-free message. A Prompt run commits `succeeded` with a handoff-eligible
  result; model execution remains disabled.
- Retry is a new run linked by `retryOf`; it never mutates the original record.
  History reads are detached, globally revisioned, newest-first, and optionally
  filtered by task/status. Logs are capped by `CRON_RUN_BOUNDS`.
- Handoff accepts only a successful, eligible Prompt run at the expected history
  revision. It creates the fixed-title `Cron Prompt handoff` conversation when no
  conversation is selected, otherwise uses the selected conversation, loads Chat
  Composer configuration, and sends exactly one normal user message. The result
  contains only workspace/conversation/message/run identities; Streaming is never
  called. A failed handoff leaves the run successful and eligible.

### Hook, Settings, and view behavior

- `useCronTaskState` loads only while `activeView === 'settings'` and
  `settingsSection === 'cron'`, retains a successful snapshot on refresh failure,
  and suppresses callbacks from navigation, service replacement, reset, or an old
  projection epoch. Service replacement clears incompatible projection and
  increments `draftResetVersion`.
- `useCronRunState` uses the same active surface but keeps independent load and
  per-target/per-run epochs. Navigation cancels visible callbacks while accepted
  canonical work may finish; service replacement clears run projection, filters,
  operations, feedback, and handoff receipt. Workspace/conversation replacement
  clears an incompatible receipt before AppShell can process it.
- Delete awaits `ConfirmPort.confirm`; cancellation or correspondence change calls
  no service operation. Same-target operations are locked while unrelated targets
  remain interactive. Task and run retry descriptors contain operation, stable IDs,
  and revisions only.
- Cron is a Settings tab/panel, not an AppView, Sidebar destination, Tool Dock
  surface, or router route. The view exposes bounded list/detail/editor layouts,
  all three action forms, run controls/history/log/result/failure detail, explicit
  failed-run retry, successful Prompt handoff, loading/empty/retained-error/
  mutation-error states, keyboard-reachable controls, and
  `data-testid="cron-task-view"` as the current worktree browser marker.
- Visible copy must identify Mock/session-only/UTC simulation and must not imply
  execution. Dynamic names, scripts, URLs, prompts, errors, and IDs wrap or scroll
  inside local panes at 1440x900 and 1024x768; the root must not overflow. The
  detail action group is full-width and wrapping below `xl`, then may become an
  auto-width non-shrinking group at `xl`; never let the group force a horizontal
  scrollbar or clip destructive controls.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Invalid draft text, five-field expression, action, URL, header, or remaining runs | `VALIDATION_ERROR`; no runtime event or canonical mutation |
| Unknown task ID | `NOT_FOUND`; canonical state unchanged |
| Stale catalog/task revision or duplicate normalized name | `VALIDATION_ERROR`; no partial update |
| Same-target transaction already active | `VALIDATION_ERROR` busy failure; unrelated targets remain available |
| Injected runtime failure | Roll back transaction; expose content-free scoped error and safe retry only where correspondence is exact |
| Reset or generation mismatch during delay | Reject/rollback delayed completion; replacement projection receives no stale result |
| Exhausted task enable request | `VALIDATION_ERROR`; task remains exhausted and disabled |
| Run against disabled/exhausted task, stale task/catalog revision, busy target, or stale retry | `VALIDATION_ERROR`; no run record and no remaining-run consumption |
| Injected infrastructure failure during run/retry | Roll back task/history transaction; no run record or consumption; expose content-free scoped retry |
| Simulated HTTP action outcome | Commit one failed run with `SIMULATED_HTTP_FAILURE`; consume exactly once and expose retry without URL/body leakage |
| Handoff of non-Prompt, failed, already handed-off, or stale run | `VALIDATION_ERROR`; history and original run remain unchanged |
| Conversation Catalog or Chat Composer handoff failure | Content-free scoped error; run remains successful and handoff-eligible; no assistant stream |
| Delete confirmation cancelled | Return `false`; call no service and change no canonical state |
| Current service result has wrong action, target, revision, capability, or shape | Controller `IPC_ERROR`; retain prior projection |
| Refresh fails after successful load | Retain detached snapshot and show a scoped retry/error strip |

## 5. Good / Base / Bad Cases

- Good: create Bash, HTTP, and Prompt drafts through the form, inspect detached
  summaries, edit finite/unlimited runs, toggle one task while another remains
  interactive, and confirm one revisioned delete.
- Good: reset a delayed Mock service and prove fixture restoration plus stale UI
  suppression without registering a timer or executing an action.
- Good: manually run Bash, retry the deterministic HTTP failure, inspect bounded
  newest-first history, hand off a successful Prompt through Catalog + Composer,
  and verify Workbench navigation without assistant streaming.
- Base: load the seeded enabled Bash, disabled unlimited HTTP, and exhausted
  Prompt tasks; project deterministic UTC next runs only for the eligible task and
  show the seeded run records with status filtering.
- Bad: decrement `remainingRuns` during N01, execute a script/request/prompt, put
  authored values in runtime events/errors/retry state, leak a URL or Prompt from
  a generic run failure, call Streaming during handoff, add Cron to Tool Dock, or
  use catalog revision changes for unrelated target updates.

## 6. Tests Required

- Domain tests assert action unions, bounds, normalization, five-field parser
  behavior, UTC deterministic next occurrence, disabled/exhausted projection,
  remaining-run legality, clone isolation, and correspondence.
- Fixture/store tests assert all kinds/states, detached reads, unique names,
  membership versus target revisions, locks, unrelated concurrency, rollback,
  reset generation, stale transactions, and exhausted enable rejection.
- Service/controller tests assert clone-before-delay, operation-name-only events,
  malformed-input no-event behavior, injected failure rollback, output validation,
  privacy, reset/late results, and Mock instance isolation. N02 run tests also
  assert deterministic Bash/HTTP/Prompt outcomes, bounded logs, finite-run
  consumption/final disablement, committed simulated failures, retry linkage,
  stale correspondence, and Catalog + Composer handoff without Streaming.
- Hook/view tests assert active-only load, retained errors, independent pending and
  retry, draft preservation/reset, all three forms, confirmation cancellation,
  correspondence-safe delete, service replacement, keyboard/Escape behavior,
  accessibility, long-content bounds, run filters/history/retry/handoff, retained
  run errors, and service/workspace/conversation stale-result suppression.
- Composition/AppShell tests assert fresh Mock stores in Mock/Tauri/mixed modes,
  one shared task/run store, Settings tab retention, lazy loading, service
  replacement, late-result suppression, handoff conversation selection/refresh,
  Workbench navigation, transcript refresh without Streaming, unrelated service
  isolation, and no Tool Dock/AppView addition.
- Final verification runs the focused Cron suite, hardcoding guard, both
  TypeScript projects, full Vitest, production build, Mock-backed Tauri debug
  no-bundle, task validation, `git diff --check`, and fresh Chrome checks at
  1440x900 and 1024x768 with screenshot hashes and geometry/error JSON.

## 7. Wrong vs Correct

Wrong: treat a Cron configuration as an execution request or put authored payloads
in generic runtime/retry state.

```typescript
runtime.logEvent(`cron ${draft.name}: ${draft.action.script}`);
setRetry({ draft });
setTimeout(() => runScript(draft.action.script), 60_000);
```

Correct: validate and clone a complete draft, record only the operation name, and
commit a revisioned Mock configuration through the service boundary.

```typescript
const input = createCronTaskCreateInput(snapshot.catalogRevision, localDraft, enabled);
const result = await controller.create(input);
if (result) applyDetachedSnapshot(result.snapshot);
// N01 records no run, result, failure, prompt handoff, timer, or host action.
```

Correct N02: construct a revision-bound run input, commit one deterministic Mock
transaction, and route Prompt handoff through existing typed services only.

```typescript
const runInput = createCronRunInput(task, taskSnapshot.catalogRevision);
const result = await cronRunController.run(runInput);
if (result) applyDetachedRunAndTaskSnapshots(result);

// Handoff composes Conversation Catalog + Chat Composer; Streaming is absent.
const handoffInput = createCronRunHandoffInput(
  promptRun.id,
  history.historyRevision,
  workspacePath,
  selectedConversationId,
);
await cronRunController.handoff(handoffInput);
```
