# Design: Mock Agent/Subagent Settings

## 1. Decision Summary

A05 adds one Mock-only Agent settings domain with two replaceable contracts: `AgentCatalogService` for revisioned templates/routes and `DelegationService` for a non-executing route test. One `MockAgentSettingsService` implements both over one `MockAgentSettingsStore` and the existing canonical `MockProviderModelStore`.

The UI remains under the existing Header Settings route. A small Settings tab strip switches between the A04 Provider/Model surface and the new Agent/Delegation surface. No Sidebar route, runtime Agent object, Stage editor, Message Bus, Todo, worktree, or backend integration is introduced.

## 2. Domain Shape

```text
AgentSettingsSnapshot
├── revision
├── modelCatalogRevision
├── capabilities
│   ├── catalog: simulated
│   ├── delegation: simulated
│   ├── execution: unavailable
│   └── persistence: session-only
├── defaultOrchestratorId
├── availableModels[]
├── templates[]
│   ├── id / kind / origin / enabled
│   ├── displayName / role / description / instructions
│   └── preferredModelId / effectiveModelId / bindingStatus
└── routes[]
    ├── id / label / enabled
    ├── sourceAgentId / targetAgentId
    └── triggerPolicy: explicit | confirm

DelegationReceipt
├── id / createdAt / outcome: simulated
├── catalog revisions
├── route / source / target identity snapshots
├── effectiveTargetModel
├── taskSummary
└── executionOccurred: false
```

The stored form contains template preferences and routes. `availableModels`, `effectiveModelId`, and `bindingStatus` are projections from the current A04 catalog and are rebuilt for every read/mutation/delegation result. A removed or disabled preferred Model remains a preference but resolves to A04's enabled canonical default with `bindingStatus='fallback'`.

## 3. Invariants and Mutations

The domain exports one exhaustive `AgentSettingsMutationInput` union for create/update/remove/toggle/default template and create/update/remove/toggle route operations. Every variant carries `expectedRevision` and `expectedModelCatalogRevision`.

Mutation flow:

1. Read the current Provider/Model snapshot and reject a stale Model catalog revision.
2. Reject a stale Agent revision.
3. Clone the complete stored Agent state.
4. Apply exactly one mutation variant.
5. Validate stable IDs, immutable kind/origin, required text, current Model preference, default orchestrator, and route references.
6. Commit once with revision + 1, or preserve the exact canonical state on any failure/no-op.
7. Project a detached snapshot against the same Provider/Model read.

Built-in templates cannot be removed. Custom templates referenced by any route cannot be removed. Disabling an endpoint does not delete routes; the route stays visible but cannot be tested. The default orchestrator normalizes to the first enabled orchestrator in fixture/catalog order. A catalog with zero enabled orchestrators is invalid; zero enabled Subagents and zero routes are valid.

## 4. Shared Model Source

`createAppServices` constructs one `MockProviderModelStore`, then injects it into A04, Composer, Queue, Streaming, and the new `MockAgentSettingsStore`. A05 never imports Provider/Model fixtures directly.

Agent mutations and delegation requests use both revisions from the rendered snapshot. If A04 changes first, A05 returns a stale-catalog validation error. A fresh read preserves the preferred ID while showing the effective canonical fallback. This keeps Agent and Provider revisions independent and avoids hidden Agent writes caused by another feature.

## 5. Store, Service, and Runtime

`MockAgentSettingsStore` owns only revisioned Agent templates/routes and a reset generation. Reads and commits deep-clone. Store methods accept an already-read Provider/Model snapshot so each operation validates and projects against one consistent catalog view.

`MockAgentSettingsService` wraps each operation in this order:

```text
capture Agent generation
-> runtime.logEvent(operation key only)
-> runtime.maybeThrow(operation key)
-> runtime.delay(operation key)
-> assert generation
-> read one Provider/Model snapshot
-> store load/mutate or delegation validation
-> runtime clock/ID for receipt
-> detached validated result
```

Delegation testing is intentionally stateless. It returns one receipt but does not add a run/history collection to the store. The receipt can echo the initiating task summary to the current UI, while ScenarioRuntime event payloads and AppError context never contain task summaries or template instructions.

## 6. Controller and AppShell Concurrency

`AgentSettingsController` has separate read, mutation, and delegation epochs. Each public method captures its epoch, awaits the relevant service, returns `null` when replaced/cancelled, validates only current output, and returns a detached value. Mutation invalidates delegation; cancellation invalidates all three.

AppShell owns canonical Agent projections and operation flags, not form drafts. It adds `settingsSection: 'providers' | 'agents'` and renders an accessible `SettingsSectionTabs` above either feature view.

- Enter Settings: preserve the last section and lazy-load only that section.
- Switch section: cancel the section being left, clear only its transient operation/error state, then load the destination.
- Leave Settings: cancel both controllers and operation tokens; preserve canonical snapshots for a later refresh.
- Agent mutation retry may retain a detached non-sensitive mutation input. Delegation request text remains component-local and is never retained for generic retry.
- Provider and Agent notifications remain independently owned; stale work from one section cannot overwrite the other.

The existing `AppView='settings'`, Header pressed state, workspace sidebar, Composer exclusion, and Pipeline-sidebar exclusion remain unchanged.

## 7. UI Composition

The Agent view follows the existing dense operational Settings language without copying Provider-specific forms:

- Header band: title, explicit Mock/non-executing badge, refresh action.
- Template rail: built-in/custom identity, kind, enabled/default status, create control.
- Detail pane: identity/instructions/Model preference form and protected/remove/default controls.
- Delegation band: route rows with source/target/trigger status and an inline add/edit form.
- Test delegation form: enabled route selector, task summary, submit, pending/error state, and latest simulated receipt.

The outer view owns fixed flex tracks and local scrolling. Repeated entities may be framed rows; page sections stay unframed, and no card is nested inside another card. The Settings tabs use tab semantics, stable dimensions, icon-plus-label controls, and visible focus states.

## 8. Compatibility and Failure Behavior

- A04 Provider mutation/import behavior and secret handling are untouched.
- Composer, Queue, Streaming, Chat tools, conversation/workspace state, Pipeline, Files, and Git remain unchanged.
- Malformed current service output becomes controller `IPC_ERROR`; stale output becomes `null` and owns no UI state.
- Injected mutation or delegation failure leaves canonical Agent state unchanged and keeps the visible local form draft.
- Disabled/missing route endpoints and stale revisions are validation errors, not simulated success.
- There is no hidden fallback to Tauri and no placeholder `invoke`.

## 9. Planned Files

```text
src/domain/agentSettings.ts
src/domain/agentSettingsForm.ts
src/contracts/AgentCatalogService.ts
src/contracts/DelegationService.ts
src/mocks/fixtures/agentSettingsFixtures.ts
src/mocks/MockAgentSettingsStore.ts
src/services/MockAgentSettingsService.ts
src/features/agent-settings/AgentSettingsController.ts
src/features/agent-settings/AgentSettingsView.tsx
src/features/settings/SettingsSectionTabs.tsx
src/app/createAppServices.ts
src/app/AppShell.tsx
src/styles/globals.css (only shared control classes if required)
.trellis/spec/frontend/agent-settings-contract.md
```

Tests stay adjacent to each domain/store/service/controller/component and in existing `createAppServices`/`AppShell` suites.

## 10. Rollback

A05 is session-memory and frontend-only. The entire feature rolls back through its single `Task-Id: A05` commit. No migration, backend data, Provider secret, filesystem state, or external Agent run exists to unwind.
