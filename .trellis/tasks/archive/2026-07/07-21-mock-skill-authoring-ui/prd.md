# Mock Skill authoring validation packaging and Stage binding

## Goal

Deliver the K03 roadmap item as an original, deterministic Mock-first Skill
authoring surface that works with the canonical installed Skill library and the
workspace-scoped Stage workflow editor. Users can create, actively validate,
package, and delete eligible Skills, and can bind an installed Skill to existing
Stages without implying filesystem, package execution, network, backend, or
durable persistence support.

## Background

- The approved roadmap contains 43 atomic tasks. K03 follows completed K01 and
  K02 and depends on completed A06.
- K01 owns the application-scoped, session-only installed Skill library. K02
  mutates that same canonical library for ClawHub installs and updates.
- A06 owns stable workspace-scoped Stage definitions and optimistic Stage
  workflow revisions. Its pre-K03 contract intentionally left Skill binding for
  this task.
- Before K03, capability contracts reported authoring and Stage binding as
  deferred and validation as stored-status-only. K03 replaces those historical
  states with explicit simulated capabilities while keeping real filesystem,
  package execution, network, Rust commands, databases, and durable storage
  disabled.
- LiveAgent is reference material only. NonaCode must use its own domain
  contracts, fixtures, components, layout, naming, and Mock scenarios.

## Requirements

### R1. Canonical Skill authoring

- The Skills surface provides a discoverable create action and an accessible
  authoring form for canonical ID, name, description, semantic-looking version,
  tags, and bounded SKILL.md-style Markdown.
- Client and domain validation reject malformed, duplicate, over-limit, or
  internally inconsistent inputs before any Mock operation event or mutation.
- A successful create appends one `source: local`, user-controlled, disabled
  Skill at revision 1, creates its preview, increments catalog revision exactly
  once, selects it, and leaves K01/K02 state coherent.
- Canceling authoring makes no service call and leaves the last valid library
  state unchanged.

### R2. Active validation

- Any installed Skill can run deterministic active validation independently of
  its stored health display.
- Validation returns a typed report with status, bounded diagnostics, checked
  timestamp, and the validated Skill revision.
- A successful validation updates canonical health/check metadata and preview
  revision atomically. Invalid validation disables a user-controlled Skill;
  always-on Skills remain protected and fixture-valid.
- Current failures preserve the last valid Skill, preview, and report and expose
  an explicit retry. Stale or superseded results cannot overwrite newer state.

### R3. Simulated package artifact

- Eligible valid Skills can produce a typed, deterministic, in-memory package
  artifact containing bounded package metadata derived from the current Skill
  and preview revisions.
- The UI labels the artifact as simulated/session-only and exposes metadata for
  inspection. It must not claim that a file was written or downloaded.
- Invalid, stale, missing-preview, or protected fixture states produce explicit
  typed failures without changing the library.

### R4. Safe deletion

- User-controlled Skills can be deleted only after explicit confirmation.
- Builtin/always-on Skills are never deletable.
- Deletion is blocked while the Skill is bound in any initialized workspace;
  the error identifies the referencing workspace/Stage records so the user can
  deliberately unbind first. No automatic silent cleanup is allowed.
- Successful deletion removes the Skill and preview atomically, increments the
  catalog revision once, keeps remaining order valid, and chooses a stable next
  selection. Cancel, failure, race, and retry preserve the last valid library.

### R5. Workspace-scoped Stage binding

- The selected Skill detail shows the active workspace's existing stable Stage
  IDs and allows binding/unbinding through the typed Stage workflow service.
- Binding metadata belongs to each stored Stage definition and never modifies
  Skill Markdown or global Skill metadata.
- A Skill with no Stage bindings is global and visible to every Stage. A bound
  Skill is visible only to its bound Stage or Stages. Each Stage projection
  exposes the resulting global-plus-bound available Skill catalog.
- Bindings differ independently across workspaces. Restore defaults and Stage
  deletion remove only the bindings owned by the affected workspace/Stage.
- Binding accepts only installed Skill IDs and existing Stage IDs, participates
  in Stage and Skill catalog optimistic revisions, and rejects stale catalog,
  reset, workspace-switch, or delayed results without partial mutation.

### R6. Deterministic Mock and replacement boundaries

- Domain types, service ports, stores, controller/state, fixtures, and React UI
  remain separated. React does not import Tauri APIs, Mock stores, IPC DTOs, or
  scenario runtime internals.
- ScenarioRuntime supplies clock, seeded IDs, controlled delays, injected
  errors, reset invalidation, and event logs for every new operation.
- The capability objects truthfully report simulated authoring, active
  validation, simulated packaging, workspace Stage binding, and session-only
  persistence while retaining disabled filesystem/package/network execution.
- K01 enable/preview/import and K02 browse/install/update/conflict behavior must
  remain compatible with the shared canonical Skill store.

### R7. Complete interaction states

- Create, validation, package, delete, and binding surfaces cover loading,
  success, validation error, injected failure, retry where safe, confirmation
  cancellation, stale result, reset, and service replacement.
- Empty and filtered-empty library states retain a visible create path.
- Controls have stable dimensions, keyboard access, labels, focus treatment,
  live status/error semantics, bounded wrapping/scrolling, and no root overflow
  or Header/Sidebar/content overlap at 1440x900 and 1024x768.

## Acceptance Criteria

- [x] AC1: A valid authoring form creates exactly one local disabled Skill and
  preview with deterministic IDs/timestamps/revisions; malformed or duplicate
  input commits nothing.
- [x] AC2: Active validation reports valid/warning/invalid diagnostics and
  atomically updates canonical health/check metadata without stale commits.
- [x] AC3: Packaging returns a deterministic in-memory artifact visibly labeled
  simulated and never invokes filesystem, network, Rust, or download APIs.
- [x] AC4: Confirmed eligible deletion removes one Skill/preview; protected or
  referenced Skills are blocked, cancellation calls no service, and failures
  retain the last valid library.
- [x] AC5: Users can bind/unbind a selected installed Skill to stable Stages in
  the active workspace; only existing IDs are accepted and bindings survive
  ordinary reads within that session.
- [x] AC6: Two workspaces can hold different bindings for the same Skill;
  unbound Skills project globally while bound Skills project only into their
  owning Stages.
- [x] AC7: Concurrent import/install/enablement/authoring/validation/deletion and
  Stage mutations obey shared locks, generations, and optimistic revisions with
  no partial or obsolete state.
- [x] AC8: Reset restores fixed Skill and Stage fixtures plus their bindings;
  service replacement and workspace switching cannot leak stale results.
- [x] AC9: Focused domain/fixture/store/service/controller/state/view/composition
  tests, hardcoding guard, full tests, production build, task validation,
  `git diff --check`, and Mock-backed Tauri debug build pass.
- [x] AC10: Fresh Chrome evidence at 1440x900 and 1024x768 covers create,
  validation, package, delete protection/success, multi-Stage binding,
  workspace isolation, failures/retry, reset, keyboard/focus behavior, and zero
  root overflow or Header/Sidebar/content overlap.

## Out Of Scope

- Real Skill directories, SKILL.md parsing/writes, archive generation/download,
  package execution, network access, ClawHub changes, Rust commands, database
  persistence, or durable workspace settings.
- Changing the SKILL.md specification, progressive loading behavior, Stage ID
  definition, Stage execution, Agent runtime routing, or real-adapter support.
- SSH/SFTP, Gateway, Remote WebUI, remote workspaces, or reconnect placeholders
  (`T04`, `R01`, and `R02` remain permanently excluded).
