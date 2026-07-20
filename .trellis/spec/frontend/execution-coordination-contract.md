# Execution Coordination Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates workspace execution policy, simulated Agent-to-Agent messages, or simulated execution Todos; changes the fourth Settings section; extends the concrete A05/A06 identity-capture seams; or coordinates these domains across composition, controllers, AppShell, and React.

A07 is deterministic, Mock-only, workspace-scoped session memory. It configures and displays collaboration state but never runs an Agent or Model, advances a Pipeline, creates a worktree, applies files, mutates Files or Git, sends a Chat turn, starts a background job, persists configuration, or adds Tauri/Rust/IPC/network behavior.

## 2. Signatures

```typescript
interface ExecutionPolicyService {
  loadPolicy(input: { workspacePath: string }): Promise<ExecutionPolicySnapshot>;
  updateStagePolicy(input: UpdateStageExecutionPolicyInput): Promise<ExecutionPolicySnapshot>;
  restorePolicyDefaults(
    input: RestoreExecutionPolicyDefaultsInput,
  ): Promise<ExecutionPolicySnapshot>;
}

interface UpdateStageExecutionPolicyInput {
  workspacePath: string;
  expectedRevision: number;
  expectedStageWorkflowRevision: number;
  stageId: string;
  mode: 'readonly' | 'worktree';
  applyPolicy: 'none' | 'explicit' | 'auto';
  allowedOutputPaths: string[];
}

interface MessageBusService {
  loadMessages(input: { workspacePath: string }): Promise<MessageBusSnapshot>;
  sendMessage(input: SendMessageInput): Promise<MessageBusSnapshot>;
}

interface SendMessageInput {
  workspacePath: string;
  expectedRevision: number;
  expectedAgentCatalogRevision: number;
  sourceAgentId: string;
  targetAgentId: string;
  body: string;
}

interface TodoService {
  loadTodos(input: { workspacePath: string }): Promise<TodoSnapshot>;
  mutateTodo(input: TodoMutationInput): Promise<TodoSnapshot>;
}

type TodoMutationInput =
  | { action: 'create-todo'; workspacePath: string; expectedRevision: number; title: string; description: string }
  | { action: 'update-todo'; workspacePath: string; expectedRevision: number; todoId: string; title: string; description: string }
  | { action: 'set-status'; workspacePath: string; expectedRevision: number; todoId: string; status: TodoStatus }
  | { action: 'remove-todo'; workspacePath: string; expectedRevision: number; todoId: string };
```

Every returned snapshot carries literal capabilities: the mutation/configuration or delivery surface is simulated, execution is unavailable, persistence is session-only, and scope is workspace. Policy additionally reports worktrees and apply as unavailable.

## 3. Contracts

- `src/domain/executionPolicy.ts`, `messageBus.ts`, and `todo.ts` separately own camelCase DTOs, bounds, capability literals, exhaustive unions, normalization, presentation catalogs, complete runtime validation, detached clones, and retry projections. React owns only selection, filters, confirmations, and authored drafts.
- `MockExecutionCoordinationStore` owns three independent revisioned maps keyed by workspace. A write clones and validates the complete target domain, checks optimistic revisions, commits at most once, and returns a detached projection. A failure or semantic no-op leaves canonical state and unrelated revisions unchanged.
- Policy preferences are keyed only by the stable A06 Stage ID. Current label, order, enabled, and required fields come from one detached `MockStageWorkflowStore` identity capture. A06-only edits change projection without incrementing the A07 policy revision; absent preferences stay dormant and return if the same ID returns.
- Legal policy shapes are exactly readonly/none/no paths, worktree/none/no paths, worktree/explicit/one-or-more paths, and worktree/auto/one-or-more paths. Paths are bounded normalized workspace-relative patterns. `auto` is descriptive only and performs no match or apply.
- Message participants come from one detached current A05 identity capture and include only enabled Agents. A send requires distinct current endpoints plus both current revisions. Stored messages snapshot source and target identities, so later rename, disable, or removal changes compose choices without rewriting history.
- Todo order is creation order. Legal transitions are pending to in-progress/cancelled; in-progress to pending/completed/cancelled; and completed/cancelled to pending. Same-state changes are no-ops. Todo has no Stage/Agent assignment and triggers no execution.
- `createAppServices` injects the same concrete A05 Agent store and A06 Stage store into A07. A07 must not create independent production Agent or Stage arrays, route through public projected Model state, or mutate either dependency.
- `MockExecutionCoordinationService` uses `ScenarioRuntime` only for operation-key events/errors, deterministic delays, IDs, timestamps, and reset generation. Events, errors, retry state, and notifications exclude message bodies, Todo title/description, output paths, workspace paths, and Agent/Stage labels.
- `ExecutionCoordinationController` owns one active workspace and six independent epochs: Policy read/mutation, Message read/send, and Todo read/mutation. Scope replacement and cancellation make late success and failure return `null`; only current output is validated and cloned.
- AppShell mirrors those domains with independent read/mutation tokens, loading/errors, and snapshots. Entering `settings/execution` reads all three concurrently. Section/view changes clear transient A07 state; workspace replacement also clears all three snapshots and reloads only while execution remains active.
- Generic retry may retain only Policy restore-defaults and Todo set-status/remove inputs. Policy updates, Message sends, and Todo create/update retain authored text only in the mounted component and require explicit resubmission.
- Settings order is `providers | agents | stages | execution`. The A07 section label is `执行与协作`; its local ARIA tabs are `策略 | 消息 | Todo`. It adds no AppView, Sidebar entry, RightSidebar tool, or Dock behavior.
- Authored Policy, Message, and Todo controls use explicit label ownership. A local validation alert has a stable ID referenced by each affected control through `aria-describedby`, and those controls expose `aria-invalid`; Message/Todo character counters remain referenced after the error clears. Refresh controls expose their current read state through `aria-busy` in addition to the visible spinner and pending lock.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty/invalid scope, identity, enum, revision, text, path, timestamp, or over-bound collection | `VALIDATION_ERROR`; canonical state unchanged |
| Readonly with apply/paths, worktree-none with paths, or worktree explicit/auto without paths | `VALIDATION_ERROR`; no partial policy write |
| Absolute, drive, UNC, traversal, duplicate, unnormalized, NUL, or over-bound output path | `VALIDATION_ERROR`; prior policy preserved |
| Policy revision or A06 Stage revision is stale, or Stage is absent | `VALIDATION_ERROR` or `NOT_FOUND`; refresh before resubmission |
| Message endpoints are equal, disabled, absent, or A05 revision is stale | `VALIDATION_ERROR`; no message appended |
| Historical Agent identity no longer exists in the current participant catalog | History remains valid and immutable; compose choices use current Agents only |
| Todo target is absent or transition is illegal | `NOT_FOUND` or `VALIDATION_ERROR`; list/revision unchanged |
| Todo status is unchanged | Valid no-op; revision and timestamps stay unchanged |
| A05/A06/A07 reset or dependency revision changes during delay | Reject stale work; reset state is not repopulated |
| Service returns malformed capability, scope, revision, projection, or mutation result | Controller throws `IPC_ERROR` before React receives it |
| Section/view/workspace replacement occurs while work is pending | Controller resolves `null`; old flags, errors, retries, and notifications cannot enter the new scope |
| Authored Policy/Message/Todo action fails | Mounted draft remains; generic retry is unavailable; explicit resubmit is required |
| Restore-defaults or Todo status/remove fails | Prior snapshot remains; a detached content-free retry may be shown |

## 5. Good / Base / Bad Cases

- Good: a Stage policy update checks both A07 and A06 revisions, returns one detached snapshot, and changes neither A06 configuration nor A03 Pipeline history.
- Good: an explicit simulated message snapshots current sender/recipient identity, increments only the Message Bus revision, and invokes no Agent, Chat, Queue, tool, or process.
- Good: a Todo create/edit/status/remove sequence preserves stable IDs/order, advances only the Todo revision, and leaves Files, Git, Pipeline, Agent, and Stage state unchanged.
- Base: zero Stages, fewer than two enabled Agents, empty message history, or an empty/filtered Todo list is valid and renders an explicit non-executing state.
- Base: returning to the section reloads canonical session state while local drafts survive local A07 tab switches but reset on workspace replacement.
- Bad: infer policy legality in JSX, duplicate Stage or Agent fixtures in a component, treat `auto` as a real apply, or let Todo status start execution.
- Bad: put authored message/Todo/path text into AppShell retry state, runtime events, errors, notifications, logs, or unrelated state.

## 6. Tests Required

- Domain/fixtures: capability literals, all bounds/enums/legal combinations/transitions, normalization, stable IDs/order, complete validation, and detached clones.
- A05/A06 capture seams: detachment, revision and reset generation, workspace isolation, rename/reorder/toggle projection, and unchanged public service behavior.
- Store/service: every operation, three-domain and instance/workspace isolation, optimistic/dependency revisions, atomic failure/no-op, deterministic IDs/times/events/errors, reset during delay, redaction, and detachment.
- Composition: one shared canonical A05 store and A06 store; no independent Agent/Stage production array; A07 mutations leave A03/A05/A06/Files/Git/Chat/Queue state deeply equal.
- Controller: missing/changed active scope, malformed current output, six independent epochs, mutation-invalidated reads, rapid replacement, cancellation, stale success/failure, and safe retry projection.
- Component: local tab keyboard behavior, loading/error/retry/unavailable/empty, all policy shapes, restore confirmation, Message history/send/failure draft, Todo CRUD/transitions/filter/remove, exact pending locks, explicit label/error/count associations, refresh busy state, accessible names, and long-content containment.
- AppShell: fourth-tab lazy concurrent reads, per-domain error isolation, authored resubmit versus content-free retry, workspace clearing/reload, tab/view/workspace stale suppression, notification isolation, and Chat/Pipeline/Files/Git preservation.
- Gates: focused A03/A05/A06/A07/Settings/AppShell tests, `pnpm check:hardcoding`, full Vitest, production build, `git diff --check`, task validation, Mock-backed Tauri debug build, and real Chrome at 1440x900 and 1024x768 with zero root horizontal overflow.

## 7. Wrong vs Correct

Wrong: duplicate identities, retain authored content, and infer that `auto` performs work.

```typescript
const participants = ['planner', 'coder'];
setRetryInput({ ...sendInput, body: draft });
if (policy.applyPolicy === 'auto') await applyWorkspaceFiles();
```

Correct: consume canonical captures through the typed service, retain only a safe retry projection, and treat policy as configuration.

```typescript
const snapshot = await controller.updatePolicy(input);
if (snapshot) setExecutionPolicySnapshot(snapshot);

setTodoRetryInput(controller.retriableTodoMutation(failedTodoInput));
// Message body and authored Todo fields remain only in the mounted form.
```
