# Mock Agent/Subagent Templates, Identity, and Delegation

## Goal

Add an original, deterministic Mock settings surface for Agent and Subagent templates, visible identity, delegation routes, and a non-executing delegation test. Agent model preferences resolve against A04's canonical Provider/Model catalog, while every UI and capability label remains explicit that A05 does not run an Agent, invoke a model, create a worktree, send a message, or persist configuration.

## Background

- The approved Mock-first roadmap assigns Agent configuration, templates, and delegation to A05. A05 depends on A04 Provider/Model settings and C06 tool approval; both are ff-only merged into `master`.
- The capability inventory separates A05 Agent catalog/delegation from C06 tool approval and from A07 message bus, Todo, worktree, and apply policy. A06 separately owns editable Stage workflows and Stage model binding.
- A04 established one canonical `MockProviderModelStore` shared by settings, Composer, Turn Queue, and Streaming. A05 must consume that same store rather than recreate Provider or Model business data.
- The current app has no Agent identity DTO, template catalog, delegation contract, fixture, service, controller, settings section, or Agent-specific tests. Existing `agent | plan | ask` Composer modes are conversation modes, not Agent identities.
- The future staged-workflow task requires explicit or confirmed dispatch and a non-blocking real runtime, but those backend/runtime mechanics remain outside this Mock UI task.

## Requirements

### R1. Typed Agent catalog and delegation contracts

- Add framework-independent camelCase DTOs for Agent kind, template origin, identity fields, preferred/effective Model binding, delegation trigger policy, delegation route, catalog capabilities, revisioned snapshot, mutations, delegation request, and delegation receipt.
- Expose replaceable `AgentCatalogService` and `DelegationService` boundaries. One Mock implementation may implement both, but React must receive them through typed service interfaces and a feature controller.
- The snapshot advertises `catalog: simulated`, `delegation: simulated`, `execution: unavailable`, and `persistence: session-only`. The delegation receipt also states that no execution occurred.
- Domain code owns trimming, deterministic length bounds, clone helpers, presentation labels, complete runtime validation, and one exhaustive mutation union. Components do not define Agent arrays, delegation routes, Model options, or business invariants.

### R2. Agent/Subagent templates and identity invariants

- Each template has a stable ID, immutable kind (`orchestrator` or `subagent`), origin (`built-in` or `custom`), enabled state, display name, role, description, instructions, and preferred Model ID.
- Users can select and edit built-in templates, create custom Agent or Subagent templates, enable/disable templates, remove only custom templates that are not referenced by a delegation route, and select the default orchestrator.
- Built-in IDs, kind, and origin are protected. Custom IDs are immutable after creation. IDs are globally unique; required identity text and instructions are trimmed and bounded.
- Every snapshot has an enabled default orchestrator. Disabling or removing the current default chooses the first remaining enabled orchestrator; a mutation that would leave none fails atomically.
- A valid catalog may have no enabled Subagent or no delegation route. Those are explicit UI empty/unavailable states, not malformed snapshots.

### R3. Canonical A04 Model projection

- `MockAgentSettingsStore` receives the same `MockProviderModelStore` instance created by `createAppServices`. No Agent fixture, component, controller, or service owns a duplicate production Model list.
- A snapshot includes the current Provider/Model catalog revision, enabled Model options, and canonical default Model. Every template exposes its preferred Model plus the currently effective Model and an `available | fallback` binding status.
- Creating or editing a preferred Model requires an enabled current Model and matching catalog revision. If A04 later disables or removes a preferred Model, reads and delegation tests resolve the effective binding to the canonical default without mutating the stored preference or the Agent revision.
- Re-enabling an available preferred Model restores it as the effective binding. A stale Provider/Model catalog revision rejects mutation or delegation atomically and requires refresh.
- Provider/Model changes continue to preserve Composer draft behavior and all A04 invariants; A05 must not alter Provider credentials, imports, default selection, Queue, or Streaming validation.

### R4. Delegation routes and non-executing delegation test

- Users can create, edit, enable/disable, and remove delegation routes. A route has a stable ID, label, enabled state, one orchestrator source, one Subagent target, and trigger policy `explicit` or `confirm`.
- Source and target must exist with the required kinds and cannot be the same template. Duplicate source/target pairs are rejected. Disabling an endpoint preserves the route but makes it unavailable; removing a referenced custom template is rejected until its routes are removed.
- Users can enter a bounded task summary and test an enabled route. The service validates both revisions and current enabled endpoints, then returns a detached deterministic receipt containing an opaque ID, timestamp, resolved identities, effective target Model, trigger policy, and `simulated` outcome.
- A delegation test never invokes a Provider, spawns an Agent/Subagent, mutates Chat/Pipeline state, emits a transcript message, creates a tool approval, writes a Message Bus/Todo item, creates a worktree, applies a diff, or persists a run.
- Task summaries and template instructions may be returned to the initiating UI where required, but never enter ScenarioRuntime events or error context. A failed test keeps the task summary only in the local form; the controller does not retain it for generic retry.

### R5. Deterministic canonical Mock behavior

- Fixture-owned built-in/custom templates and delegation routes cover enabled, disabled, default, explicit, confirm, and fallback-capable states. React and controllers never recreate these collections.
- One session-memory store owns the Agent revision, templates, default orchestrator, and delegation routes. Every mutation checks Agent and Model catalog revisions, stages a detached complete snapshot, validates it, and commits exactly once.
- Duplicate identity, invalid kind/ownership, stale revision, last-orchestrator removal, invalid Model preference, referenced-template removal, or invalid route fails before canonical state changes. Returned snapshots and receipts are detached.
- `MockAgentSettingsService` uses `ScenarioRuntime` clock, ID, delay, injected error, reset generation, and operation events. Events contain operation keys only, never instructions or task summaries.
- Reset restores canonical fixtures and prevents delayed work from repopulating reset state. Separate runtime/store/service instances remain isolated.

### R6. Controller, App Shell, and Settings integration

- Add an `AgentSettingsController` with independent read, mutation, and delegation epochs. Replaced or cancelled success/failure resolves `null`; only current results are runtime-validated and cloned for React.
- Keep `AppView='settings'` as the single Header settings route. Add an accessible Settings tab strip for `Provider & Models` and `Agents & Delegation`; do not add a new top-level Sidebar destination.
- AppShell loads only the active Settings section, cancels the previous section's work when tabs change, and cancels both controllers when Settings closes. Provider and Agent errors, pending flags, retries, and late results stay isolated.
- Entering Agent settings must not clear Chat drafts, change the current conversation/workspace, mutate Provider settings, show the Composer, or show the Pipeline right sidebar. Returning to the workbench preserves existing scoped state.
- Provider/Model updates made in the other tab appear on the next Agent refresh. A stale Agent form receives an explicit revision error rather than silently overwriting newer data.

### R7. Accessible, bounded Agent settings UI

- The Agent section uses bounded local panes for template navigation and selected-template editing, plus an unframed delegation-routes area and delegation test form. It does not use nested cards or marketing-style composition.
- Cover loading, catalog error/retry, valid no-Subagent/no-route states, template selection, create/edit/toggle/default/remove, route create/edit/toggle/remove, Model fallback, mutation pending/error/retry, delegation pending/error/resubmit, and successful simulated receipt.
- Forms have labels, deterministic validation messages, keyboard submission/cancel behavior, disabled repeat actions, and status/alert announcements. Destructive actions require an explicit in-view confirmation.
- Long IDs, names, roles, instructions, route labels, Model labels, task summaries, receipts, and errors wrap or scroll locally.
- At 1440x900 and 1024x768, root/body horizontal overflow is zero; settings content never overlaps the header/sidebar and every action remains reachable through local scrolling.

### R8. Compatibility, documentation, and hard boundaries

- Add an English executable Agent settings contract and synchronize the frontend index, directory, component, state-management, type-safety, Provider/Model, and relevant Chat/tool contracts.
- Do not add Agent runtime, inference, Provider SDK/network calls, Tauri commands, Rust, IPC, database/schema changes, filesystem writes, config persistence, package dependencies, or copied LiveAgent source/structure/assets.
- Do not implement A06 Stage workflow CRUD/order/model binding; A07 worktree/apply policy, Message Bus, Todo, run orchestration, or background progress; C06 tool approval behavior; Skills/MCP binding; or real delegation confirmation dialogs.
- Keep the hardcoding baseline at zero new and zero stale findings.

## Acceptance Criteria

- [ ] Domain and fixture tests cover template/route identity, deep cloning, bounds, default-orchestrator invariants, valid empty Subagent/route states, Model projection/fallback, and complete snapshot/receipt validation.
- [ ] Store/service tests cover load, template and route CRUD, default fallback, referenced-template protection, stale Agent/Model revision rejection, atomic failures, injected errors/delays/events, detachment, reset/delayed-reset isolation, and separate-instance isolation.
- [ ] Shared-composition tests prove Agent settings consume the same current Provider/Model store as A04/Composer/Queue/Streaming, use canonical default fallback, restore re-enabled preferences, and contain no independent production Model array.
- [ ] Delegation tests prove explicit/confirm routes, disabled/missing endpoints, deterministic receipt IDs/times, effective target Model, no persisted run, and no instruction/task-summary content in runtime events or errors.
- [ ] Controller tests cover malformed service output, independent epochs, rapid replacement, stale success/failure suppression, cancellation, and delegation input exclusion from retained retry state.
- [ ] Component tests cover every R7 workflow and state with accessible names/announcements, destructive confirmation, disabled repeat actions, and bounded overflow classes.
- [ ] AppShell tests cover Settings tabs, section-specific lazy loading/cancellation, Provider/Agent error isolation, Header pressed state, Composer/Pipeline exclusion, return-state preservation, current Model refresh/fallback, and stale navigation/tab-switch isolation.
- [ ] The Agent settings contract and related frontend specs are synchronized without claiming A06/A07, real execution, persistence, or backend capability.
- [ ] Focused Agent/Provider/AppShell tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, real-browser checks, and post-merge master regression all pass.

## Out of Scope

- Real Agent/Subagent execution, scheduler, process lifecycle, streaming progress, resume, cancellation, transcript cards, or usage accounting.
- Stage workflow configuration/model overrides (A06), execution/worktree/apply policy, Message Bus, Todo, or orchestration (A07).
- Tool catalog/permission configuration or tool-call approval/results (C06), Skill visibility/binding (K03), Memory handoff, or Pipeline lifecycle changes.
- Durable configuration, remote services, Provider calls, secrets, IPC, Rust, Tauri commands, filesystem/config writes, or database work.
- Fully automatic delegation, nested Subagent delegation, runtime Agent graph editing, or more trigger policies than `explicit | confirm`.
