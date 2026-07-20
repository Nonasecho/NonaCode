# Design: Mock Execution Policy and Coordination Controls

## 1. Decision Summary

A07 adds one workspace-scoped, deterministic Mock coordination feature behind three replaceable ports:

- `ExecutionPolicyService` for A06 Stage policy preferences;
- `MessageBusService` for simulated Agent-to-Agent history and send;
- `TodoService` for simulated workspace Todo CRUD and status transitions.

One `MockExecutionCoordinationStore` owns three independently revisioned workspace maps. One `MockExecutionCoordinationService` implements all three ports over that store and the shared concrete A05/A06 stores. One `ExecutionCoordinationController` owns workspace scope plus independent read/mutation epochs for each subdomain.

The UI is the fourth section of the existing Header Settings route, labeled `执行与协作`, with local `策略 | 消息 | Todo` tabs. A07 adds no top-level route, Sidebar item, RightSidebar tool, or Dock behavior.

All behavior is session-memory and non-executing. No policy setting creates a worktree or applies files; a Message Bus send invokes no Agent; a Todo transition starts no task.

## 2. Domain and Port Shape

### 2.1 Policy

```text
ExecutionPolicySnapshot
|- workspacePath / revision / stageWorkflowRevision
|- capabilities
|  |- configuration: simulated
|  |- execution: unavailable
|  |- worktrees: unavailable
|  |- apply: unavailable
|  |- persistence: session-only
|  `- scope: workspace
`- stages[] (current A06 order)
   |- stageId / stageLabel / stageEnabled / stageRequired
   |- mode: readonly | worktree
   |- applyPolicy: none | explicit | auto
   `- allowedOutputPaths[]
```

`ExecutionPolicyService` exposes `loadPolicy`, `updateStagePolicy`, and `restorePolicyDefaults`. Update and restore inputs carry `workspacePath`, `expectedRevision`, and `expectedStageWorkflowRevision`.

### 2.2 Message Bus

```text
MessageBusSnapshot
|- workspacePath / revision / agentCatalogRevision
|- capabilities: delivery simulated, execution unavailable, persistence session-only
|- participants[] (current enabled A05 identity projection)
`- messages[]
   |- id / sentAt / outcome: simulated
   |- source identity snapshot
   |- target identity snapshot
   `- body
```

`MessageBusService` exposes `loadMessages` and `sendMessage`. Send carries both current Bus and Agent catalog revisions plus source/target Agent IDs and body. There is no delete, edit, read-receipt, broadcast, queue, or delivery-status mutation because approved evidence requires only Message Bus history and explicit simulated communication.

### 2.3 Todo

```text
TodoSnapshot
|- workspacePath / revision
|- capabilities: mutations simulated, execution unavailable, persistence session-only
`- items[]
   |- id / title / description
   |- status: pending | in-progress | completed | cancelled
   `- createdAt / updatedAt
```

`TodoService` exposes `loadTodos` and one exhaustive mutation union: create, update, set-status, and remove. Create/update are authored operations; status/remove are the only generic-retry candidates.

The three snapshots and action families stay in `executionPolicy.ts`, `messageBus.ts`, and `todo.ts` rather than a catch-all DTO module. Presentation catalogs, clone helpers, bounds, form normalization, and complete validation stay framework independent.

## 3. Canonical A05/A06 Identity Captures

A07 needs coherent identities but must not route through projected Model state or duplicate catalogs.

### 3.1 Agent capture

`MockAgentSettingsStore` gains a concrete read-only capture:

```text
AgentIdentityCatalogCapture
|- generation
|- revision
`- agents[]: id / kind / enabled / displayName / role
```

`captureIdentityCatalog()` returns a detached value from stored A05 state. `assertIdentityCatalogCurrent(capture)` checks both generation and Agent revision. It deliberately excludes instructions, routes, preferred/effective Models, Provider revision, and delegation behavior.

Message composition includes only enabled participants. Stored messages snapshot source and target identity at send time, so later rename/disable/removal changes compose choices but never rewrites history.

### 3.2 Stage capture

`MockStageWorkflowStore` gains a concrete workspace capture:

```text
StageIdentityCatalogCapture
|- generation / workspacePath / revision
`- stages[]: id / enabled / required / label
```

`captureIdentityCatalog(workspacePath)` uses the same canonical workspace state as A06 and returns a detached ordered value. `assertIdentityCatalogCurrent(capture)` checks generation, workspace ownership, and authored Stage revision. It deliberately excludes Model projection and Provider revision.

Policy rows are projected in current Stage order and keyed only by ID. A06 rename/reorder/toggle changes presentation without mutating A07 revision. A newly visible ID uses fixture-owned defaults. A preference for an absent ID remains dormant and returns if the same stable ID is recreated; this mirrors A06 retained Model preferences and avoids hidden writes during reads.

## 4. Policy Invariants

Stored policy state contains only its revision and per-Stage preferences. Projection combines it with one current Stage capture.

Legal combinations are exact:

| Mode | Apply policy | Allowed output paths |
|---|---|---|
| `readonly` | `none` | empty |
| `worktree` | `none` | empty |
| `worktree` | `explicit` | one or more |
| `worktree` | `auto` | one or more |

Allowed output values are bounded workspace-relative patterns. Form normalization trims, converts backslashes to `/`, removes duplicate separators, and removes duplicate values while preserving order. Validation rejects absolute/drive/UNC paths, `.`/`..` segments, empty segments, NUL, duplicates, and collection/string bounds. The patterns are displayed only; A07 never matches them against host files.

Default fixture policy is readonly/none for design, research, and audit; coding is worktree/explicit with fixture-owned source/test path patterns. Unknown Stage IDs default to readonly/none. Restore defaults removes workspace overrides and advances policy revision only when the visible authored policy changes.

`auto` is a future preference literal. Capability copy and every confirmation state that no apply occurred.

## 5. Message Bus Invariants

Each workspace has an independent revisioned message array initialized from deterministic raw fixture specs. Fixture specs own message text, IDs, order, and fixed times; initialization resolves canonical A05 identities once and stores detached identity snapshots.

Send flow:

1. Capture current A07 generation and A05 identity catalog before delay.
2. Validate workspace, optimistic Bus revision, Agent revision, bounded trimmed body, distinct source/target IDs, and enabled current participants.
3. Generate ID/time through `ScenarioRuntime` and construct one complete detached message.
4. Recheck A07 generation and A05 capture, clone the complete workspace Bus state, append once, validate, then commit revision + 1.
5. Return a detached snapshot with current compose participants.

Messages remain in canonical insertion order; fixture and runtime IDs/times make that order deterministic. Runtime events contain only `message-bus.load` or `message-bus.send`, never body, workspace, or identity text. Send failure leaves the local body draft mounted and offers explicit resubmission only.

## 6. Todo Invariants

Each workspace has an independent revisioned Todo array initialized from deterministic fixtures. IDs are immutable and unique. Title is required and bounded; description is optional and bounded. Canonical order is creation order and does not change on edit/status mutation.

Legal transitions are:

```text
pending -> in-progress | cancelled
in-progress -> pending | completed | cancelled
completed -> pending
cancelled -> pending
```

A same-status request is a semantic no-op and preserves revision. Invalid targets/transitions and stale revisions fail atomically. Create/update normalize authored fields before the service boundary. Only set-status/remove inputs can be cloned into AppShell retry state.

No Todo has Stage or Agent assignment in A07. The approved capability evidence does not require that coupling, and adding it would create orphan/reconciliation semantics unrelated to the requested minimum Todo workflow.

## 7. Store, Service, Runtime, and Reset

`MockExecutionCoordinationStore` owns:

```text
policyStates: Map<workspacePath, ExecutionPolicyState>
messageStates: Map<workspacePath, MessageBusState>
todoStates: Map<workspacePath, TodoState>
generation: number
```

Each method validates input, clones the complete target state, applies exactly one exhaustive action, validates the result, and commits once. No-op policy/Todo mutations preserve revision. Returned values are detached. Separate store/runtime/service instances remain isolated.

`MockExecutionCoordinationService` injects `ScenarioRuntimeLike`, the A07 store, `MockAgentSettingsStore`, and `MockStageWorkflowStore`. Every operation follows capture -> operation-key event/error -> deterministic delay -> generation/dependency recheck -> store method -> detached validation. Todo operations capture only A07 generation; policy captures A06; Bus captures A05.

`reset()` increments A07 generation and clears all three workspace maps. Delayed work cannot repopulate reset state. A05/A06 resets are independently caught by their capture generations even when their fixture revisions return to `1`.

## 8. Controller and AppShell Concurrency

`ExecutionCoordinationController` owns one active workspace and six independent epochs:

- policy read / mutation;
- Message Bus read / send;
- Todo read / mutation.

Starting a mutation invalidates only the matching read. `setActiveWorkspace` and `cancelAll` invalidate all six. Every public method validates active scope before the service call, drops replaced/cancelled success and failure as `null`, validates only current output, and returns a detached value.

AppShell keeps independent snapshot/loading/error/pending/retry tokens for the three subdomains. Entering `settings/execution` loads all three concurrently so local tab counts and empty/error states are immediately accurate. A failure in one subdomain does not hide or clear the other two.

- Switching away from `execution` cancels all A07 controller epochs and clears only transient A07 pending/error/retry state.
- Leaving Settings cancels Provider, Agent, Stage, and A07 controllers.
- Workspace replacement cancels and clears every visible A07 projection, changes controller scope, and reloads all three only if the execution section remains active.
- Generic policy retry stores only restore-defaults. Generic Todo retry stores only status/remove. Policy edits, Bus body, and Todo create/edit text stay component-local.
- A07 success/failure notifications use section-owned request tokens, so stale results cannot enter another Settings section or workbench.

## 9. UI Composition

The fourth Settings section uses one unframed bounded root with a compact header and local tablist:

- Header: workspace path, Mock/session-only/no-execution badges, section refresh, and explicit no-real-worktree/apply copy.
- Policy: ordered Stage rail plus selected policy detail. Mode uses a segmented control; apply policy uses a typed option menu; allowed paths use one bounded line-per-pattern textarea; restore defaults requires inline confirmation.
- Messages: bounded chronological history plus a compose form with source/target Agent menus and message textarea. A sent row is labeled simulated and contains immutable identity snapshots.
- Todo: status filter tabs, create/edit form, deterministic list, status action menu, and remove confirmation.

Subtabs use ARIA tab semantics and keyboard Left/Right/Home/End behavior. All pending operations disable their exact repeated action and scope/selection changes that could discard a current commit. Long values use local wrap/scroll. The Settings root retains zero horizontal overflow at 1024x768 and 1440x900.

## 10. Compatibility and Non-Interference

- A03 Pipeline service/controller/state is never injected into A07. Policy `applyPolicy` is a distinct configuration union and never calls `mutateLifecycle` or appends a ledger entry.
- A05/A06 public services, DTOs, revisions, UI, and mutations are unchanged. Their only extension is a concrete Mock-store identity capture used by composition.
- A07 never imports `PipelineLifecycleAction`, file/document/Git services, Chat/Queue/Tool services, Tauri APIs, Rust/IPC DTOs, host path libraries, or process/worktree APIs.
- Composition regression snapshots Pipeline, Agent, Stage, Files, Git, Chat/Queue, and workspace/conversation state before A07 actions and proves they remain unchanged.

## 11. Planned Files

```text
src/domain/executionPolicy.ts
src/domain/messageBus.ts
src/domain/todo.ts
src/contracts/ExecutionPolicyService.ts
src/contracts/MessageBusService.ts
src/contracts/TodoService.ts
src/mocks/fixtures/executionCoordinationFixtures.ts
src/mocks/MockExecutionCoordinationStore.ts
src/services/MockExecutionCoordinationService.ts
src/features/execution-coordination/ExecutionCoordinationController.ts
src/features/execution-coordination/ExecutionCoordinationView.tsx
src/domain/settingsNavigation.ts
src/features/settings/SettingsSectionTabs.tsx
src/app/createAppServices.ts
src/app/AppShell.tsx
.trellis/spec/frontend/execution-coordination-contract.md
```

Tests remain adjacent and extend composition, Settings tabs, Mock service contract, and AppShell suites.

## 12. Rollback

A07 is frontend-only and session-memory. Its one `Task-Id: A07` feature commit can be reverted without migration, backend state, worktree/process cleanup, file/Git rollback, Pipeline repair, or external coordination.
