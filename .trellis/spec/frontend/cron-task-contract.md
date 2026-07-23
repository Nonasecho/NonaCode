# Cron Task Management Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates the application-scoped
Cron task catalog, changes the Cron Settings section, or extends the N01 Mock
surface toward N02.

N01 is Mock-first, session-only, deterministic, and configuration-only. It adds
no host scheduler, JavaScript timer, shell process, network request, model call,
durable storage, database, Tauri/Rust/IPC Cron command, execution log, result,
failure record, remaining-run consumption, or prompt handoff. N02 may extend the
same store family with accepted execution transactions without changing these
N01 configuration boundaries.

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
  logs: 'deferred';
  results: 'deferred';
  promptHandoff: 'deferred';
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
- `MockCronTaskStore` owns canonical records, membership/task revisions, locks,
  reset generation, and detached transaction results. Each `createAppServices`
  composition creates a fresh store and `MockCronTaskService`, including mixed or
  Tauri-mode composition because no real Cron adapter exists.
- `CronTaskController` validates service output and correspondence. The hook owns
  projection epochs, pending/error/retry state, selection, and draft reset version;
  the view owns authored create/edit fields only.

### Domain, schedule, and remaining runs

- Cron expressions are standard five-field expressions, normalized before input
  construction and parsed by `croner` behind the Cron domain wrapper.
- The wrapper always uses `mode: '5-part'`, `timezone: 'Etc/UTC'`, and `paused: true`.
  It may calculate one deterministic `nextRunAt` from an injected `Date`, but it
  never registers a timer or calls a host scheduler.
- `remainingRuns` is `null` for unlimited, a positive integer for authored finite
  runs, and `0` only for canonical exhausted fixtures. N01 never decrements it.
  Disabled or exhausted tasks have `nextRunAt: null`; an exhausted task cannot be
  enabled.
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
- IDs, timestamps, delays, injected failures, reset generation, and events come
  only from `ScenarioRuntimeLike`. Events, errors, notifications, and generic
  retry descriptors never contain names, expressions, scripts, URLs, headers,
  bodies, prompts, or working directories. Create/update authored drafts remain
  component-local after failure; only content-free delete/enable/disable inputs
  may be retried.

### Hook, Settings, and view behavior

- `useCronTaskState` loads only while `activeView === 'settings'` and
  `settingsSection === 'cron'`, retains a successful snapshot on refresh failure,
  and suppresses callbacks from navigation, service replacement, reset, or an old
  projection epoch. Service replacement clears incompatible projection and
  increments `draftResetVersion`.
- Delete awaits `ConfirmPort.confirm`; cancellation or correspondence change calls
  no service operation. Same-target operations are locked while unrelated targets
  remain interactive. Retry descriptors contain operation and revisions only.
- Cron is a Settings tab/panel, not an AppView, Sidebar destination, Tool Dock
  surface, or router route. The view exposes bounded list/detail/editor layouts,
  all three action forms, loading/empty/retained-error/mutation-error/retry states,
  keyboard-reachable controls, and `data-testid="cron-task-view"` as the current
  worktree browser marker.
- Visible copy must identify Mock/session-only/UTC simulation and must not imply
  execution. Dynamic names, scripts, URLs, prompts, errors, and IDs wrap or scroll
  inside local panes at 1440x900 and 1024x768; the root must not overflow.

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
| Delete confirmation cancelled | Return `false`; call no service and change no canonical state |
| Current service result has wrong action, target, revision, capability, or shape | Controller `IPC_ERROR`; retain prior projection |
| Refresh fails after successful load | Retain detached snapshot and show a scoped retry/error strip |

## 5. Good / Base / Bad Cases

- Good: create Bash, HTTP, and Prompt drafts through the form, inspect detached
  summaries, edit finite/unlimited runs, toggle one task while another remains
  interactive, and confirm one revisioned delete.
- Good: reset a delayed Mock service and prove fixture restoration plus stale UI
  suppression without registering a timer or executing an action.
- Base: load the seeded enabled Bash, disabled unlimited HTTP, and exhausted
  Prompt tasks; project deterministic UTC next runs only for the eligible task.
- Bad: decrement `remainingRuns` during N01, execute a script/request/prompt, put
  authored values in runtime events or retry state, add Cron to Tool Dock, or use
  catalog revision changes for unrelated target updates.

## 6. Tests Required

- Domain tests assert action unions, bounds, normalization, five-field parser
  behavior, UTC deterministic next occurrence, disabled/exhausted projection,
  remaining-run legality, clone isolation, and correspondence.
- Fixture/store tests assert all kinds/states, detached reads, unique names,
  membership versus target revisions, locks, unrelated concurrency, rollback,
  reset generation, stale transactions, and exhausted enable rejection.
- Service/controller tests assert clone-before-delay, operation-name-only events,
  malformed-input no-event behavior, injected failure rollback, output validation,
  privacy, reset/late results, and Mock instance isolation.
- Hook/view tests assert active-only load, retained errors, independent pending and
  retry, draft preservation/reset, all three forms, confirmation cancellation,
  correspondence-safe delete, service replacement, keyboard/Escape behavior,
  accessibility, long-content bounds, and N02 boundary absence.
- Composition/AppShell tests assert fresh Mock stores in Mock/Tauri/mixed modes,
  Settings tab retention, lazy loading, service replacement, late-result
  suppression, unrelated service isolation, and no Tool Dock/AppView addition.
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
