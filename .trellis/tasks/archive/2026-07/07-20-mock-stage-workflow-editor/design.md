# Design: Mock Stage Workflow Editor

## 1. Decision Summary

A06 adds one workspace-scoped, Mock-only Stage workflow domain behind a replaceable `StageWorkflowService`. Each workspace owns one ordered list of editable Stage definitions. The store consumes the existing canonical `MockProviderModelStore` so Stage Model preferences use the same enabled catalog and fallback semantics as A04/A05.

The UI remains inside the existing Header Settings route as a third `Stages & Workflow` tab. A06 is configuration-only. It does not reuse the Pipeline run ledger, invoke an Agent or Model, configure execution/worktree policy, or persist settings.

## 2. Domain Shape

```text
StageWorkflowSnapshot
|- workspacePath
|- revision
|- modelCatalogRevision
|- capabilities
|  |- configuration: simulated
|  |- execution: unavailable
|  |- persistence: session-only
|  `- scope: workspace
|- defaultModelId
|- availableModels[]
`- stages[] (array order is workflow order)
   |- id / enabled / required
   |- label / description
   |- preferredModelId
   |- effectiveModelId
   `- modelBindingStatus: available | fallback
```

Stored state contains only `revision` and authored Stage fields. `availableModels`, `defaultModelId`, `effectiveModelId`, and `modelBindingStatus` are projections rebuilt from the current A04 catalog on every read or write result.

The exhaustive mutation union contains:

```text
create-stage
update-stage
remove-stage
toggle-stage
set-stage-required
reorder-stage
```

Every mutation carries `workspacePath`, `expectedRevision`, and `expectedModelCatalogRevision`. Restore defaults is a separate destructive service operation carrying the same scope and revisions.

## 3. Invariants and Mutation Flow

Stage IDs are trimmed, bounded, unique within one workspace, and immutable after creation. Labels are required and bounded; descriptions are optional and bounded. Array order is canonical workflow order. Empty, all-disabled, and all-optional arrays are valid because A06 configures a future workflow but does not execute it.

Mutation flow:

1. Capture one detached Provider/Model snapshot with its revision and reset generation; reject a stale caller Model revision.
2. Resolve the workspace state and reject a stale workflow revision.
3. Clone the complete workspace state.
4. Apply exactly one exhaustive mutation.
5. Validate IDs, fields, target/index ownership, and any newly selected preferred Model.
6. Compare authored Stage state only. Preserve the current revision on a semantic no-op; otherwise recheck the Provider revision/reset-generation token and commit once with revision + 1.
7. Project and return one detached snapshot against the same captured Provider/Model snapshot.

Removing a Stage removes only that configuration row. No Pipeline entry, Agent route, Skill binding, or execution artifact exists to clean up in A06. Reorder accepts one existing Stage ID and a bounded target index; moving to the current index is a no-op.

Restore defaults replaces only the active workspace Stage array with a fresh fixture clone. It preserves revision on an already-default workflow and otherwise advances revision once. The lower-level test/runtime reset restores all fixture state and advances a reset generation so delayed service work cannot repopulate state after reset.

## 4. Canonical Model Projection

`createAppServices` constructs one `MockProviderModelStore` and injects it into Provider settings, Composer, Queue, Streaming, Agent settings, and the new `MockStageWorkflowStore`. The Stage store/service constructors require that injected dependency; they do not have a default path that silently creates another production Model store.

`MockProviderModelStore` exposes a coherent versioned capture containing a detached snapshot, revision, and reset generation, plus an assertion that both revision and generation still match. A Stage service captures that token before deterministic delay and asserts it afterwards; the Stage store asserts it again immediately before a changed commit. This catches both ordinary Provider mutations and a Provider reset whose fixture revision happens to equal the pre-reset revision. Synchronous no-op/read projection uses the captured snapshot and never combines separate catalog reads.

Stage creation or an update that changes `preferredModelId` requires a currently enabled Model from `projectProviderModelComposerCatalog`. Existing stored preferences may later become unavailable. Reads then retain the preferred ID, use the canonical default as `effectiveModelId`, and report `fallback` without changing workflow revision. Re-enabling the preferred Model restores `available` on the next read.

A06 does not consume or mutate the Agent catalog. A05 remains a roadmap sequencing dependency so Agent/Delegation configuration exists before workflow configuration, but Stage-to-Agent selection is deliberately not added to the A06 contract.

## 5. Store, Service, and Runtime

`MockStageWorkflowStore` owns a `Map<workspacePath, StageWorkflowState>` and a reset generation. Workspace paths are trimmed, required, and used as the canonical Map key. Known and dynamic workspaces resolve to independent fixture clones. Reads and commits deep-clone; no state object is shared across workspaces or instances.

`MockStageWorkflowService` wraps each operation in this order:

```text
capture Stage-store generation and one Provider/Model versioned snapshot
-> runtime.logEvent(operation key only)
-> runtime.maybeThrow(operation key)
-> runtime.delay(operation key)
-> assert Stage generation and Provider revision/reset generation
-> store load/mutate/restore against the captured Provider snapshot
-> detached validated result
```

For a changed mutation or restore, the store performs the Provider token assertion again immediately before committing. App composition resets Stage, Agent, and Provider stores in a deterministic order; each delayed Stage operation is nevertheless guarded by both Stage and Provider generations, so reset order cannot create a mixed generation.

Events contain no workspace path, Stage text, or Model label. Domain `AppError` context names fields/operations only and never echoes authored values.

## 6. Controller and AppShell Concurrency

`StageWorkflowController` owns an active workspace plus independent read and mutation epochs. `setActiveWorkspace` invalidates both epochs. Starting a mutation increments the read epoch before calling the service so an older refresh cannot overwrite the committed result. Each public operation validates scope before calling the service, drops replaced/cancelled success and failure as `null`, validates only current output, and returns a detached snapshot.

AppShell adds `settingsSection: 'providers' | 'agents' | 'stages'` and Stage-specific snapshot/loading/error/mutation/retry state.

- Enter Settings: preserve the remembered section and load only it.
- Switch sections: cancel the section being left and clear only its transient state. The three-tab keyboard order is Providers, Agents, Stages; Arrow keys cycle in that order, Home selects Providers, and End selects Stages.
- Change workspace while Stage settings is active: cancel Stage work, clear the old Stage projection, set controller scope, and load the new workspace.
- Leave Settings: cancel Provider, Agent, and Stage controllers while preserving detached snapshots and unrelated workbench state.
- Provider mutation: Stage fallback appears on its next refresh; no hidden Stage mutation occurs.
- Generic retry stores only detached content-free Stage actions. Its union excludes create/update variants entirely; create/update text remains component-local.

## 7. UI Composition

The Stage view follows the existing dense Settings language:

- Header band: active workspace path, Mock/session-only/non-executing badges, refresh, and restore-defaults action.
- Stage rail: ordered rows with enabled/required/fallback status, selection, create action, and up/down icon controls.
- Detail pane: immutable ID display plus label, description, Model preference, enabled, and required controls.
- Empty state: an unframed prompt with one create command; no placeholder business rows.

The Stage rail and detail pane are bounded local scroll regions. Repeated rows may be framed; page sections remain unframed and no card is nested inside another card. Remove and restore defaults use explicit inline confirmation. At narrow width, controls wrap within their pane without changing root width.

## 8. Compatibility and Failure Behavior

- Existing Provider/Model, Agent/Delegation, Composer, Queue, Streaming, Chat, Files, Git, and Pipeline behavior remains unchanged.
- A malformed current service snapshot becomes controller `IPC_ERROR`; a stale controller result becomes `null`.
- An injected write failure preserves canonical workflow state and the mounted local form draft.
- A stale workflow or Model revision is a visible validation error requiring refresh; it never silently overwrites current state.
- Tauri composition still receives the Mock Stage workflow service. There is no placeholder `invoke` and no claimed backend capability.
- Existing `PIPELINE_STAGE_CATALOG`, `STANDARD_STAGE_SEQUENCE`, ledger entries, and lifecycle validation remain run-history concepts and are not edited to represent A06 configuration.

## 9. Planned Files

```text
src/domain/stageWorkflow.ts
src/domain/stageWorkflowForm.ts
src/contracts/StageWorkflowService.ts
src/mocks/fixtures/stageWorkflowFixtures.ts
src/mocks/MockStageWorkflowStore.ts
src/services/MockStageWorkflowService.ts
src/features/stage-workflow/StageWorkflowController.ts
src/features/stage-workflow/StageWorkflowView.tsx
src/features/settings/SettingsSectionTabs.tsx
src/app/createAppServices.ts
src/app/AppShell.tsx
.trellis/spec/frontend/stage-workflow-contract.md
```

Tests remain adjacent to each domain/store/service/controller/component and extend existing `SettingsSectionTabs`, `createAppServices`, and `AppShell` suites.

## 10. Rollback

A06 is frontend-only and session-memory. Its one `Task-Id: A06` feature commit can be reverted without migration, backend state, Provider secret, Pipeline run, filesystem change, or external process cleanup.
