# Mock Cron bash/http/prompt CRUD enable and remaining runs

## Goal

Add an application-scoped, Mock-first Cron management surface where users can
create, inspect, edit, delete, enable, and disable bash, HTTP, and prompt tasks,
including finite or unlimited remaining-run configuration. The surface must be
fully driven by a replaceable typed service and deterministic scenario runtime
without implying that a host scheduler, shell process, network request, model
run, durable database, or Tauri command exists.

## Background And Confirmed Facts

- The approved 43-task roadmap assigns task CRUD, enablement, and remaining runs
  to N01. N02 separately owns logs, execution results, failures, and prompt
  handoff.
- N01 depends on the completed deterministic Mock runtime (F02) and App Shell
  boundaries (F06). It does not depend on N02 or add a backend capability.
- The repository currently has no Cron domain model, service port, Mock store,
  fixture, feature state, product surface, or test. `AppServices` and Settings
  navigation therefore require explicit composition work.
- The public capability reference exposes Cron as a Settings workflow with a
  cron expression, remaining executions, and bash/http/prompt task kinds. This
  task uses only those observable product concepts and creates an independent
  NonaCode contract, component structure, visual treatment, fixtures, and tests.
- Existing MCP Server management supplies the closest repository-owned CRUD and
  enable/disable transaction pattern. Existing Memory Organizer state supplies
  the closest deterministic schedule-projection pattern. Neither contract is a
  Cron contract and neither will be reused as one.

## Requirements

### R1. Dedicated Typed Cron Boundary

- Add a framework-independent Cron domain contract and replaceable
  `CronTaskService`; React depends only on typed feature state/actions.
- Add a fresh application-scoped Mock Cron store and service for each
  `createAppServices` composition. The Mock remains the explicit implementation
  even when other services use Tauri because no real Cron adapter exists.
- Validate and detach every service input/output. UI, feature code, and domain
  code must not import Tauri APIs, Rust command names, IPC/database DTOs, or Mock
  fixture/store implementation details.
- Capabilities must explicitly report session-only state, simulated scheduling
  and mutations, disabled host/network/model execution, deferred logs/results,
  and deferred prompt handoff.

### R2. Complete Task Model For Three Kinds

- Every task has a stable ID, task revision, name, optional description,
  five-field cron expression, enabled state, remaining runs, created/updated
  timestamps, deterministic next-run projection, and one discriminated action.
- Bash actions contain a multiline script and optional working directory.
- HTTP actions contain a method, URL, optional headers, and optional body. Header
  names are unique case-insensitively and authored values remain private to the
  task boundary.
- Prompt actions contain prompt text and an optional working directory. N01
  stores the prompt only; it does not choose a conversation, send a message, or
  run a model.
- Remaining runs are either a positive integer or `null` for unlimited. Seeded
  exhausted tasks may expose `0`, but create/update cannot configure a negative
  value. An exhausted task cannot be enabled.
- Domain-owned presentation catalogs expose kind labels, HTTP methods, status
  labels, and schedule/remaining-run summaries so JSX does not own business
  option arrays or map protocol literals ad hoc.

### R3. Deterministic Schedule Semantics

- Accept standard five-field cron expressions. Invalid expressions are rejected
  before a mutation reaches canonical state.
- Expression parsing and next-occurrence calculation use a proven browser-safe
  parser behind a small Cron-owned wrapper; NonaCode does not hand-roll cron
  parsing.
- Next-run projection is calculated from the injected scenario clock. Disabled
  or exhausted tasks expose no next run. The projection must never schedule a
  JavaScript or host timer.
- N01 never consumes or decrements remaining runs because it does not execute a
  task. N02 may later extend the same store with accepted run transactions.

### R4. Revisioned CRUD And Canonical State

- Loading returns one validated snapshot containing capabilities, catalog
  revision, and detached task records.
- Create validates a complete authored draft, allocates ID/time through the
  scenario runtime, commits once, and selects the created task in the feature
  projection.
- Update requires the current task and catalog revisions and may change basic,
  schedule, remaining-run, and action fields atomically.
- Catalog revision changes only when membership changes through create/delete;
  update/enable/disable advance only the target task revision so unrelated target
  transactions can complete independently against one catalog membership.
- Delete requires confirmation plus current revisions and removes exactly one
  task. Cancellation changes nothing.
- Canonical membership/revisions, active target operations, and reset generation
  prevent stale, duplicate, conflicting, or late mutations from committing.

### R5. Enable And Disable Lifecycle

- Enable and disable are explicit typed operations with target-level pending,
  failure, retry, and success state.
- A target cannot run overlapping update/delete/enable/disable transactions.
  Unrelated targets remain interactive.
- Enable revalidates the expression and remaining-run legality. Disable preserves
  all authored configuration. Current failures roll back transient state without
  losing the last successful snapshot.
- Safe retry is available only while the service identity, target identity, and
  expected revisions still correspond to the failed operation.

### R6. Settings Product Surface

- Add Cron as a first-class Settings section rather than a Tool Dock surface or
  separate router. The existing Settings navigation and AppShell state remain
  the navigation source of truth.
- The surface uses a bounded list/detail layout with create/edit forms, clear
  task-kind selection, schedule and remaining-run summaries, enable/disable,
  edit, and confirmed delete controls.
- Authored create/edit drafts stay component-local, survive recoverable service
  errors, and clear only after successful acceptance or explicit cancel.
- Initial loading, empty, retained refresh failure, mutation failure, retry,
  pending, and success states are visible and scoped to their owning operation.
- Long names, scripts, URLs, header values, prompts, and errors remain inside
  local wrapping/scrolling at 1440x900 and 1024x768. Controls are labelled,
  keyboard reachable, and have stable dimensions.
- Visible copy must clearly identify the surface as Mock/session-only and avoid
  claiming that schedules or actions execute on the host.

### R7. Deterministic Runtime, Privacy, And Reset

- `ScenarioRuntimeLike` is the only source of IDs, timestamps, controlled delay,
  injected failure, reset invalidation, and operation events.
- Every structurally valid service call logs one operation-name-only event.
  Scripts, URLs, headers, bodies, prompts, working directories, schedules, and
  task names must not enter runtime events, generic notifications, generic retry
  descriptors, or generic error messages.
- The Mock service clones authored inputs before delay. Reset restores fixtures,
  advances generation, invalidates delayed completions, and returns detached
  state.
- Service replacement, Settings navigation, cancellation, or unmount suppresses
  stale UI projection without pretending to revoke an already accepted store
  mutation.

### R8. Compatibility And Independent Verification

- Existing Settings sections, AppShell navigation, workspace state, MCP, Skills,
  Memory, Terminal/Jobs, and service composition behavior remain compatible.
- N01 does not add Cron to Tool Dock catalogs, mutate unrelated feature state, or
  depend on Background Job logs.
- Domain, fixture, store/service, controller/hook, view, composition, and AppShell
  integration tests cover happy, empty, loading, error/retry, confirmation,
  revision conflict, reset, service replacement, and late-result behavior as
  applicable.
- Final verification includes focused tests, hardcoding guard, both TypeScript
  projects, full tests, production build, Mock-backed Tauri debug no-bundle,
  task validation, diff hygiene, and fresh Chrome acceptance at both required
  viewport sizes.

## Acceptance Criteria

- [x] AC1: A dedicated Cron domain/service boundary validates and clones all
  task/action/snapshot/capability inputs and outputs, and every composition owns
  an isolated deterministic Mock store. Covers R1-R3.
- [x] AC2: Bash, HTTP, and prompt drafts expose all required kind-specific fields,
  reject invalid inputs, and round-trip without leaking private authored content
  into events, notifications, errors, or retries. Covers R2 and R7.
- [x] AC3: Standard five-field expressions are parser-validated; next-run values
  derive from the injected clock; disabled/exhausted tasks have no next run; no
  timer or real execution is started. Covers R3.
- [x] AC4: Create, update, and confirmed delete commit exactly once with catalog
  and task revision protection; cancellation, stale input, conflicts, injected
  failure, reset, and late completion leave canonical state correct. Covers R4
  and R7.
- [x] AC5: Enable/disable supports per-target pending, rollback, scoped errors,
  correspondence-safe retry, and unrelated-target concurrency; exhausted tasks
  cannot be enabled. Covers R5.
- [x] AC6: Cron is reachable as a Settings section and provides a complete bounded
  list/detail/editor workflow with loading, empty, retained error, retry, pending,
  success, long-content, keyboard, and accessible-control states. Covers R6.
- [x] AC7: Settings/AppShell navigation preserves accepted Cron state and intended
  drafts, service replacement resets incompatible projections, and Cron actions
  do not mutate unrelated services or Tool Dock catalogs. Covers R6-R8.
- [x] AC8: Focused and integration tests prove Mock contract behavior, UI actions,
  confirmation, reset, race/late-result suppression, and N02 boundary absence.
  Covers all requirements.
- [x] AC9: Hardcoding, TypeScript, full tests, production build, Tauri debug
  no-bundle, task validation, and `git diff --check` all pass. Covers R8.
- [x] AC10: Fresh-Chrome workflows at 1440x900 and 1024x768 cover creation of all
  three task kinds, edit, enable/disable, finite/unlimited remaining runs,
  confirmed delete, navigation retention, error hygiene, and responsive geometry
  with no root overflow, clipping, unnamed controls, or incoherent overlap.
  Covers R2-R8.

## Out Of Scope

- Cron execution, run-now, automatic remaining-run decrement, execution logs,
  stdout/stderr, HTTP responses, result detail, failure drilldown, retrying a
  failed execution, history timelines, or prompt handoff. These belong to N02.
- Real shell/model/network execution, host timers, OS scheduler registration,
  background workers, filesystem mutation, durable persistence, database or
  migration work, Rust/Tauri commands, IPC DTOs, or a real Cron adapter.
- Conversation creation/selection, Chat message sending, model/provider selection,
  tool approval, Pipeline/Agent execution, notifications containing authored
  task payloads, or reuse of Background Job logs as Cron evidence.
- Copying external code, component structure, styling, assets, wording, tests, or
  internal protocols.

## Planning Status

- Repository and public-interface evidence resolve the product semantics and
  technical boundaries; no blocking product-intent question remains.
- Goal-mode authorization permits activation after planning validation without
  an additional confirmation pause.

## Acceptance Evidence

- `research/acceptance-matrix.md` maps AC1-AC10 to executable and browser evidence.
- `research/quality-gates.md` records 13 focused files / 155 tests, 172 full-suite
  files / 1115 tests, hardcoding, TypeScript, production/Tauri builds, task
  validation, and diff hygiene.
- `research/browser-verification.md` and `.json` record fresh Chrome 151 workflows,
  exact geometry, application error channels, screenshot hashes, and visual review
  at 1440x900 and 1024x768.
