# Mock Skills Library Management

## Goal

Deliver an original, replaceable Mock Skill library surface inside the existing
Skills application view. Users can inspect the current library, search and
filter it, enable or disable eligible Skills, preview detached Skill content,
import a Skill through the platform directory boundary, and understand stored
health and availability status without any real filesystem mutation, package
execution, network access, Tauri command, or backend implementation.

## Background and Confirmed Facts

- The approved K01 roadmap scope is Skill library, enablement, preview, import,
  and status. F03 and F06 are complete dependencies, and `master@f22f896` is the
  clean base for `feat/mock-skills-library-ui`.
- The Sidebar already exposes one application-scoped `skills` view, but it still
  renders an `即将上线` placeholder and has no typed Skill boundary.
- The approved public-surface inventory requires a NonaCode-owned domain
  contract, deterministic fixture/Mock adapter, replaceable UI boundary, and
  applicable loading/empty/error/retry/race coverage.
- K02 exclusively owns ClawHub search, detail, install, update, and conflict
  workflows. K03 exclusively owns Skill authoring, active validation, packaging,
  and Stage binding. K01 may display stored validation/health metadata but does
  not run those K03 operations.
- Real SkillsManager integration, Skill directory writes, durable settings,
  package archives, and ClawHub network work remain deferred.

## Requirements

### R1. Typed Boundary and Canonical State

- Add a framework-independent Skill library domain, typed service port,
  deterministic fixture/canonical Mock store, Mock service, controller,
  AppShell-scoped hook, and Skills view.
- A Skill has a stable bounded ID and name, description, source, version,
  enablement policy, stored health/status projection, timestamps, tags, and a
  detached preview manifest. Collections are ordered, bounded, unique, and
  validated before canonical commit.
- State is application-scoped and session-only. Every app composition owns a
  fresh independent library. Mock, Tauri, and mixed configurations inject the
  Mock boundary until a real adapter is separately approved.
- Capabilities explicitly identify simulated mutations/import, fixture preview,
  session-only persistence, and disabled filesystem/network/package execution.

### R2. Library Discovery and Status

- Render deterministic builtin, local, and imported examples plus an explicit
  valid empty state. Users can select a Skill and filter by text, enablement,
  source, and stored health without component-owned business arrays.
- Stored health is explicit typed data (`ready`, `needs-attention`, or `invalid`)
  with bounded status detail and last-checked time. K01 displays this projection
  but offers no Validate command.
- Loading, empty, success, no matching results, retained-data load error/retry,
  selected-Skill replacement, and long-content states are accessible and
  independently testable.

### R3. Enablement

- Eligible Skills can transition between enabled and disabled through an
  observable pending operation with deterministic success/failure feedback.
- Always-on Skills remain enabled and expose a clear non-interactive policy.
  Invalid Skills cannot be enabled. Disabling does not delete or alter preview
  content.
- Mutations carry the expected Skill revision and reject stale, missing,
  illegal, or duplicate target operations atomically. Operations on unrelated
  Skills may overlap.
- Reset, service replacement, navigation, selection change, or delayed obsolete
  completion must not overwrite current UI intent or replacement state.

### R4. Read-only Preview

- The selected Skill exposes a read-only preview containing its canonical
  manifest fields and bounded original fixture Markdown content. Preview data is
  detached from canonical state and cannot be edited in K01.
- Preview loading, missing preview, retained preview error/retry, selection
  change, reset, and stale/late result behavior are explicit.
- Markdown is shown as inspectable source/plain content in K01; active authoring
  and rendered-package verification belong to K03.

### R5. Import Simulation

- Import starts only after `PlatformPort.directory.pickDirectory` returns a
  path. Cancellation calls no Skill service and produces no failure.
- The selected path is transient operation input only. The deterministic Mock
  service simulates discovery of a validated fixture candidate and returns a
  canonical Skill; it performs no directory read/write and persists no path.
- Import exposes selecting/importing/success/failure states, rejects stale
  catalog revisions and duplicate Skill identity atomically, retains the last
  valid library after failure, and supports an explicit safe retry of the same
  transient in-memory selection while the service instance remains current.
- Import result, canonical state, runtime events, errors, notifications, DOM
  after success, task artifacts, and logs must not expose the selected local
  path. Service replacement clears pending import intent and safe retry state.

### R6. Deterministic Runtime and Privacy

- `ScenarioRuntime` is the only source of IDs, timestamps, controlled delay,
  injected failure, reset generation, and operation events.
- Every well-formed service invocation logs exactly one operation-name-only
  event. Structurally invalid input logs none. Events contain no Skill name,
  content, tags, path, error copy, or fixture payload.
- No ambient time, randomness, timer, filesystem/config write, package manager,
  subprocess, network request, IPC, Rust command, database, or durable
  persistence is permitted.
- The hardcoding guard remains at zero new and zero stale findings.

### R7. Product Surface and Accessibility

- Replace only the existing Skills placeholder; preserve the `skills` AppView,
  Sidebar behavior, and unrelated feature state across navigation.
- Use a responsive master/detail workspace with stable dimensions, locally
  contained scrolling/wrapping, accessible labels, keyboard operation, visible
  focus, live feedback, and disabled duplicate actions.
- At 1440x900 and 1024x768, dynamic descriptions, IDs, versions, tags, status
  details, preview content, timestamps, and errors have zero root horizontal
  overflow and no Header/Sidebar overlap.

## Acceptance Criteria

- [x] K01 has typed domain/service/fixture/store/service/controller/hook/view
  boundaries with contract and behavior tests.
- [x] Users can list, search, filter, select, refresh, and inspect deterministic
  builtin/local/imported Skills across success, empty, no-match, retained-error,
  retry, replacement, and long-content states.
- [x] Eligible Skills enable/disable with pending, success, failure, retry,
  stale-result, reset, and service-replacement coverage; always-on and invalid
  policies cannot be bypassed.
- [x] Users can load a detached read-only preview with loading, missing,
  retained-error/retry, selection-race, and stale suppression coverage.
- [x] Directory import covers cancel, pending, success, duplicate/stale
  rejection, injected failure, safe retry, reset, and service replacement while
  performing no real filesystem operation and leaking no selected path.
- [x] App composition injects one fresh Mock Skill library for Mock/Tauri/mixed
  runtime configurations, and replacing the existing placeholder does not
  change unrelated service behavior or navigation restoration.
- [x] Focused tests, hardcoding gate, full tests, production build, task
  validation, `git diff --check`, Mock-backed Tauri debug build, and Chrome
  checks at 1440x900 and 1024x768 pass.

## Out of Scope

- ClawHub browse/search/detail/install/update/conflict behavior (K02).
- Skill creation/editing, active validation, packaging/export, deletion, or
  Stage/workspace binding (K03).
- Real SkillsManager/Tauri adapter, filesystem discovery or mutation, package
  extraction, durable enablement/import settings, network access, or backend
  changes.
- Memory injection, Chat `$` reference behavior, context-token accounting, or
  execution-time Skill routing.

## Notes

- Planning evidence is recorded under `research/`.
- This is a complex task and requires `design.md` plus `implement.md` before
  activation.
