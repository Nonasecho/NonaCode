# Mock Execution Policy, Message Bus, and Todo Controls

## Goal

Add an original, deterministic Mock surface where a workspace can configure how its editable A06 Stages would use readonly/worktree isolation and none/explicit/auto apply policy, inspect simulated Agent-to-Agent messages, and manage simulated execution Todos. The feature exposes configuration and collaboration state only: it does not run a Pipeline, invoke an Agent or Model, create or merge a worktree, apply files, mutate Git, or persist settings.

## Background

- The approved Mock-first roadmap assigns worktree/apply policy, Message Bus, and Todo to A07 after A03, A05, and A06. All three dependencies are complete and ff-only merged.
- A03 owns immutable Pipeline run history, lifecycle transitions, and a no-write Mock Apply receipt. A07 must not rewrite A03 summaries, details, Stage entries, lifecycle state, Files, or Git.
- A05 owns Mock Agent/Subagent templates, delegation routes, and stateless non-executing delegation receipts. A07 may reference canonical Agent identities but must not duplicate or mutate the A05 catalog.
- A06 owns workspace-scoped editable Stage identity/order/Model preference. A07 may reference canonical Stage IDs but must not duplicate Stage definitions or turn configuration changes into execution.
- The broader `07-16-staged-multi-model-workflow` task describes future real orchestration. A07 is only the replaceable frontend contract, deterministic session-memory Mock adapter, UI, and tests required by the current roadmap.

## Requirements

### R1. Typed replaceable boundary

- Add separate framework-independent camelCase snapshots and typed `ExecutionPolicyService`, `MessageBusService`, and `TodoService` ports. One Mock implementation may implement all three ports over one isolated store.
- Domain code owns bounds, exhaustive action unions, complete runtime validation, detached clones, capability literals, and presentation catalogs. React owns only selection, drafts, filters, and confirmations.
- Every snapshot states that policy, messages, and Todos are simulated/session-only and that execution, real worktrees, filesystem apply, and persistence are unavailable.

### R2. Stage execution policy projection

- Store workspace-scoped policy preferences keyed only by canonical A06 Stage ID, including `readonly | worktree`, `none | explicit | auto`, and bounded workspace-relative allowed output patterns.
- Legal combinations are: readonly + none + no paths; worktree + none + no paths; or worktree + explicit/auto + at least one valid path. Invalid, duplicate, absolute, traversal, over-bound, or stale writes fail atomically and preserve the last valid policy.
- Current Stage label/order/enabled/required fields are projected from one versioned A06 identity capture. Reorder/rename/toggle changes presentation without changing A07 revision; new IDs receive fixture-owned defaults; absent IDs are hidden while their preference remains dormant and restores if the same stable ID returns.
- Every policy write carries both the A07 policy revision and A06 Stage workflow revision. A07 never writes A06 Stage fields or A03 Pipeline history.
- Policy changes are configuration only. `auto` must not silently apply anything; UI copy must describe the future policy rather than claim an action occurred.

### R3. Deterministic Mock Message Bus

- Project current enabled participants against a versioned canonical A05 Agent identity capture and workspace scope without duplicating the Agent catalog.
- Support deterministic list and explicit Agent-to-Agent send. A message has stable ID/order, bounded body, simulated sent time/outcome, and immutable sender/recipient identity snapshots; source and target must be distinct enabled current Agents.
- Preserve existing message history when an Agent is renamed, disabled, or removed. Catalog changes affect only current compose choices and `agentCatalogRevision`.
- Cover loading, valid empty/unavailable-participant, failure/resubmit, stale-result, and long-content states.
- Authored message content remains local until explicit submission and must not enter generic retry, runtime event names, error context, or unrelated notifications.
- Sending a Mock message creates only a detached session-memory record. It must not invoke delegation, Chat/Turn Queue, tools, a Model, Pipeline, or an external process.

### R4. Deterministic Mock Todo state

- Provide workspace-scoped Todo records with stable identity, bounded title/description, deterministic creation order, and statuses `pending | in-progress | completed | cancelled`.
- Support create, edit, set-status, and remove. Legal transitions are pending to in-progress/cancelled; in-progress to pending/completed/cancelled; completed/cancelled to pending. Same-state changes are no-ops.
- Authored create/edit failures preserve the mounted form and require explicit resubmission. Only content-free status/remove actions may enter generic retry.
- Cover valid empty, loading, failure/retry/resubmit, stale-result, filtered status, and long-content states.
- Todo changes create no background job, Agent run, Chat message, Pipeline mutation, file write, or persisted record.

### R5. Shared stores, concurrency, and reset

- Extend the concrete Mock A05/A06 stores with detached versioned identity captures and generation assertions, then inject those same store instances into A07 composition. Public A05/A06 service contracts and behavior remain unchanged.
- Use `ScenarioRuntime` for clock, IDs, delay, errors, reset generation, and operation events. Events and errors contain operation/field keys only, never authored messages, Todo text, workspace paths, Agent labels, or output paths.
- Controllers own workspace scope and independent read/mutation epochs. Workspace/view replacement makes late success and failure resolve `null` and prevents stale data, flags, errors, retries, or notifications from crossing scope.
- Returned snapshots and retained content-free retry actions are detached. Reset prevents delayed work from repopulating reset state; separate instances remain isolated.

### R6. Product integration and accessibility

- Add a fourth `execution` section to the existing Header Settings route, labeled `执行与协作`, with local `策略 | 消息 | Todo` tabs. Do not add a Sidebar/AppView destination, RightSidebar tool, or T01 Dock behavior.
- Only the active Settings section loads. Entering A07 loads its three independent projections; switching sections or leaving Settings cancels A07 work. Workspace changes clear all prior A07 projections and reload only while this section is active.
- Keep Provider, Agent, Stage, Pipeline, Chat, Files, and Git state isolated. Entering A07 must not clear Chat drafts, alter conversation/workspace selection, or show controls that imply real execution.
- Use dense, bounded, keyboard-accessible controls with explicit pending locks, accessible names/status/alerts, destructive confirmation where applicable, and local wrapping/scrolling for long paths, IDs, messages, Todos, and errors.
- At 1440x900 and 1024x768, document/body horizontal overflow is zero, controls remain reachable, and no shell surface overlaps.

### R7. Documentation and hard boundaries

- Add an English executable frontend contract and synchronize only directly affected specs.
- Add no package dependency, Tauri command, Rust/IPC/database/schema code, filesystem/Git write, Provider SDK/network call, real subagent scheduler, worktree process, or durable config.
- Keep the hardcoding guard at zero new and zero stale findings.

## Acceptance Criteria

- [ ] Domain/fixture tests cover capability literals, exhaustive validation, bounds, legal policy combinations, stable IDs/order, detached clones, and complete snapshot validation.
- [ ] Store/service tests cover workspace and instance isolation, policy/message/Todo workflows, optimistic revisions, atomic failure/no-op behavior, runtime errors/delays/events, reset during delay, redaction, and detachment.
- [ ] Composition tests prove A07 consumes the same canonical current A05 Agent and A06 Stage stores and contains no independent production identity arrays.
- [ ] Controller tests cover active-workspace guards, malformed output, independent epochs, rapid replacement, workspace/view switches, stale success/failure suppression, cancellation, and authored-content exclusion from generic retry.
- [ ] Component/AppShell tests cover the fourth Settings tab and keyboard order, local Policy/Message/Todo tabs, happy/empty/loading/error/retry/resubmit states, all policy combinations, Message send/history, Todo CRUD/transitions/filtering, pending locks, accessible interaction, state isolation, and bounded long content.
- [ ] Regression tests prove A07 changes do not mutate A03 Pipeline lifecycle/history, A05 Agent settings, A06 Stage settings, Files, Git, Chat transcript/queue, or real platform state.
- [ ] Focused A03/A05/A06/A07/AppShell tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, real-browser checks, and post-merge master regression all pass.

## Out of Scope

- Real Pipeline orchestration, automatic Stage progression, task dispatch, Agent/Model execution, streaming progress, or audit-driven coding retries.
- Real worktree creation/lifecycle, diff application, merge/cherry-pick, output-path enforcement, Files/Git mutation, or A03 Apply behavior changes.
- Stage-to-Agent or Stage-to-Skill binding, Agent catalog mutation, Chat/Turn Queue/tool integration, Message Bus delivery to running agents, or Todo-driven automation.
- Persistence, remote synchronization, import/export, Tauri/Rust/IPC/database/filesystem/config/network work, or new dependencies.

## Notes

- Roadmap ID: A07.
- Planned branch: `feat/mock-execution-policy-controls`.
- Final feature commit: `feat(frontend): add mock execution policy controls` with `Task-Id: A07`.
