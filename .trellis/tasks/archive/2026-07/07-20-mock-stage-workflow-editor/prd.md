# Mock Stage Workflow CRUD, Ordering, and Model Binding

## Goal

Add an original, deterministic Mock settings surface where each workspace owns one editable Stage workflow. Users can create, edit, enable, mark required or optional, remove, and reorder Stage definitions, and bind each Stage to an A04 Model preference. The feature is configuration-only: it does not run a Pipeline, invoke a Model or Agent, create a worktree, apply changes, or persist configuration.

## Background

- The approved Mock-first roadmap assigns Stage workflow CRUD, ordering, and Model binding to A06. A04 and A05 are complete and ff-only merged into `master`.
- A04 established one canonical `MockProviderModelStore`. A06 must consume that store instead of recreating Provider or Model data.
- A05 established Agent/Delegation settings, but A06 does not add Stage-to-Agent binding. A05 is a sequencing dependency; execution-time Agent selection and orchestration remain outside this task.
- A01-A03 own immutable Pipeline ledger, detail, timeline, and lifecycle state. Editable Stage configuration must remain a separate domain and must never rewrite a Pipeline run or its `stagesSnapshotJson`.
- The superseded `07-17-mock-stage-config-ui` mixed Provider CRUD, Stage configuration, worktree/apply policy, and output paths. A06 keeps only the Stage workflow and Model-binding portion; A07 owns execution policy and K03 owns Skill binding.
- The product-level workflow requirement is one workspace-scoped ordered Stage configuration, initially seeded with design, research, coding, and audit examples. It is not a catalog of multiple named workflow templates.

## Requirements

### R1. Typed Stage workflow contract

- Add framework-independent camelCase DTOs for workflow capabilities, Stage definitions, Model preference/effective binding, revisioned snapshots, load/reset inputs, and one exhaustive mutation union.
- Expose one replaceable `StageWorkflowService` boundary. React receives it only through typed app composition and a feature controller.
- A snapshot advertises `configuration: simulated`, `execution: unavailable`, `persistence: session-only`, and workspace scope. No copy may imply that saving or reordering starts a run.
- Domain code owns trimming, deterministic bounds, clone helpers, presentation labels, complete runtime validation, and business invariants. Components do not define default Stages, Model arrays, ordering rules, or mutation semantics.

### R2. One ordered workflow per workspace

- Each workspace has one independent ordered Stage array. A Stage has a stable immutable ID, enabled state, required/optional state, label, bounded description, and preferred Model ID.
- Users can create, select, edit, enable/disable, mark required/optional, remove, and move a Stage up or down. Reordering changes array order without changing Stage identity.
- Default fixtures contain design, research, coding, and audit Stages with distinct enabled/required combinations and Model preferences.
- Stage IDs are unique within each workspace, trimmed, bounded, and immutable after creation. Required labels are trimmed and bounded. Unknown mutation variants, duplicate IDs, invalid indexes, and missing targets fail atomically.
- A workflow with zero Stages, zero enabled Stages, or only optional Stages is valid configuration. The UI presents an explicit empty/not-ready state; future execution policy may reject it, but A06 does not invent an execution invariant.

### R3. Canonical A04 Model projection

- `MockStageWorkflowStore` receives the same `MockProviderModelStore` instance created by `createAppServices`. No Stage fixture, component, controller, or service owns a duplicate production Model list.
- A snapshot includes the current Model catalog revision, enabled Model options, and canonical default Model. Every Stage exposes its preferred Model, effective Model, and `available | fallback` binding status.
- Creating or changing a preferred Model requires an enabled current Model and matching Model catalog revision.
- If A04 later disables or removes a preferred Model, reads project the canonical default without mutating the stored preference or Stage workflow revision. Re-enabling it restores the preferred effective Model.
- Every mutation and restore-defaults request carries both workflow and Model catalog revisions. A stale revision rejects atomically and requires refresh.
- A06 never mutates Provider credentials/imports/defaults or A05 Agent/Delegation state.

### R4. Deterministic workspace store and Mock service

- One session-memory store owns workspace-keyed Stage workflow revisions and definitions. Known and dynamic non-empty workspace paths remain isolated.
- Every write clones the complete target workflow, checks both revisions, applies exactly one action, validates the result, and commits once. Failures and no-ops preserve canonical state and revision.
- Provider/Model reads used by Stage operations carry one coherent detached snapshot plus revision/reset-generation token. Delayed work and writes recheck that token before projecting or committing, so a Provider mutation or reset cannot produce a mixed-catalog Stage result.
- Returned snapshots and mutation inputs retained outside a local form are detached. Resetting the Mock store restores canonical fixtures and prevents delayed work from repopulating reset state.
- The user-facing restore-defaults operation restores the fixed default Stage definitions for only the active workspace and advances that workspace revision when state changes.
- `MockStageWorkflowService` uses `ScenarioRuntime` clock/delay/error/reset generation and operation events. Events and error context contain operation keys only, never workspace paths, Stage labels/descriptions, or Model labels.
- Separate runtime/store/service instances remain isolated.

### R5. Controller concurrency and retry boundaries

- Add a `StageWorkflowController` with active-workspace ownership and independent read/mutation epochs. Starting a mutation invalidates older reads; replaced or cancelled success/failure resolves `null`; only current output is runtime-validated and cloned.
- Workspace changes invalidate every Stage request. A late read, mutation, or restore result from workspace A cannot update workspace B.
- Generic retry may retain only content-free actions such as toggle, required/optional, reorder, remove, and restore-defaults. Create/update authored text never enters AppShell retry state and requires explicit form resubmission.
- Rapid repeated actions are disabled while current mutation work is pending.

### R6. Settings and AppShell integration

- Keep `AppView='settings'` as the single Header settings route. Extend the accessible Settings tab strip to `Provider & Models`, `Agents & Delegation`, and `Stages & Workflow`; do not add a Sidebar destination.
- Only the active Settings section loads. Switching sections cancels the section being left. Leaving Settings cancels all three controllers.
- The Stage section is scoped to the active workspace. Changing workspace while it is visible cancels stale Stage work, clears only the prior Stage projection, and loads the new workspace.
- Provider/Model changes appear on the next Stage refresh as fallback/restored bindings. Provider, Agent, and Stage errors/pending/retries remain isolated.
- Entering Stage settings must not clear Chat drafts, change conversation selection, mutate Pipeline state, show the Composer, or show the Pipeline right sidebar. Returning to the workbench preserves existing state.

### R7. Accessible bounded Stage editor

- Render a dense settings editor with a bounded Stage navigation rail and selected-Stage detail pane. Reordering uses familiar up/down icon controls with accessible names and disabled boundary states; no drag library is added.
- Cover loading, load error/retry, valid empty workflow, selection, create/edit, toggle, required/optional, remove confirmation, reorder, Model fallback, mutation error, safe retry, authored resubmit, restore-defaults confirmation, and workspace-switch states.
- Forms have labels, deterministic validation messages, keyboard submit/cancel behavior, pending locks, focus-visible controls, and status/alert announcements. Removing a Stage and restoring defaults require explicit in-view confirmation.
- Long workspace paths, IDs, labels, descriptions, Model labels, and errors wrap or scroll locally.
- At 1440x900 and 1024x768, document/body horizontal overflow is zero; content does not overlap Header/sidebar, and all actions remain reachable through local scrolling.

### R8. Documentation and hard boundaries

- Add an English executable Stage workflow contract with all seven Trellis code-spec sections and synchronize the frontend index, directory, component, state-management, type-safety, Provider/Model, Agent, and Pipeline contracts that are directly affected.
- Do not add real execution, Stage runtime status, Pipeline writes, Agent invocation/delegation, worktree/apply policy, allowed output paths, Message Bus, Todo, Skill binding, persistence, Tauri commands, Rust, IPC, database/schema, filesystem writes, Provider SDK/network calls, or package dependencies.
- Do not alter existing Pipeline Stage presentation/order fixtures to represent editable workflow configuration.
- Keep the hardcoding baseline at zero new and zero stale findings.

## Acceptance Criteria

- [ ] Domain and fixture tests cover bounds, stable identity, detached clones, default four-Stage ordering, valid empty/all-disabled/all-optional workflows, Model projection/fallback/restore, and complete snapshot validation.
- [ ] Store/service tests cover workspace isolation, every CRUD/toggle/required/reorder action, invalid targets/indexes, stale workflow/Model revisions, atomic failure/no-op behavior, restore defaults, runtime errors/delays/events, reset during delay, detachment, and instance isolation.
- [ ] Shared-composition tests prove Stage settings consume the same current Provider/Model store as A04/A05/Composer/Queue/Streaming and contain no independent production Model array.
- [ ] Controller tests cover active-workspace guards, malformed output, replacement epochs, rapid mutations, workspace switches, stale success/failure suppression, cancellation, and authored-content exclusion from generic retry.
- [ ] Component tests cover every R7 state with accessible names/announcements, boundary-disabled reorder controls, destructive confirmations, local draft preservation, and bounded overflow classes.
- [ ] AppShell tests cover the third Settings tab, active-section lazy loading/cancellation, workspace-scoped refresh, Provider/Agent/Stage error isolation, Header pressed state, Composer/Pipeline exclusion, return-state preservation, Model fallback/restore, and stale navigation/workspace/tab suppression.
- [ ] The new Stage workflow contract and related specs stay explicit that A06 is Mock/session-only and does not claim A07/K03/Pipeline runtime behavior.
- [ ] Focused A04-A06/AppShell tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, real-browser checks, and post-merge master regression all pass.

## Out of Scope

- Multiple named workflow templates, workflow import/export, durable workspace configuration, remote synchronization, or migration.
- Stage-to-Agent template binding, delegation-route execution, Agent/Subagent runs, or Provider calls.
- Runtime Pipeline creation/status/timeline/lifecycle, task dispatch, automatic Stage selection, background progress, retry orchestration, or in-flight workflow edits.
- Execution mode, worktree/apply policy, allowed output paths, Message Bus, Todo, run traceability, or audit rejection loops (A07).
- Skill visibility/binding or ClawHub behavior (K03), Memory handoff, tool approvals, terminal/Dock behavior, IPC/Rust/database/filesystem/config work.
