# Technical Design: Mock Skills Library Management

## 1. Architecture and Ownership

K01 replaces the existing Skills placeholder with a dedicated, application-
scoped feature stack:

```text
SkillsLibraryView
  -> useSkillLibraryState
     -> SkillLibraryController
        -> SkillLibraryService
           -> MockSkillLibraryService
              -> MockSkillLibraryStore
                 -> skillLibraryFixtures
```

`createAppServices` constructs one fresh `MockSkillLibraryStore` and
`MockSkillLibraryService` per composition. `AppShell` mounts the hook above view
routing so accepted canonical operations can finish while another AppView is
active and the current library is restored when users return. UI and hook code
depend only on the typed service and `PlatformPort.directory`.

No Tauri Skill adapter, IPC DTO, Rust command, filesystem reader/writer,
archive/package operation, network request, or persistence layer is added.

## 2. Domain Contracts

### 2.1 Skill identity and capabilities

`src/domain/skillLibrary.ts` owns bounds, discriminated unions, input/result
validation, clone helpers, correspondence checks, retry projections, and labels.

```typescript
type SkillSource = 'builtin' | 'local' | 'imported';
type SkillHealth = 'ready' | 'needs-attention' | 'invalid';
type SkillEnablementPolicy = 'always-on' | 'user-controlled';

interface SkillLibraryCapabilities {
  adapter: 'mock-scenario';
  persistence: 'session-only';
  enablement: 'simulated';
  preview: 'fixture';
  import: 'simulated';
  filesystemAccess: 'disabled';
  packageExecution: 'disabled';
  networkAccess: 'disabled';
  authoring: 'deferred';
  validation: 'status-only';
  stageBinding: 'deferred';
  scope: 'application';
}
```

Stable IDs and names are bounded lowercase protocol identifiers. Display text,
version, tags, status detail, and preview content are bounded. Lists have fixed
maximums, stable ordering, unique IDs/names/sort order, and detached values.

### 2.2 Canonical snapshots and previews

```typescript
interface SkillLibraryItem {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string;
  version: string;
  source: SkillSource;
  enablementPolicy: SkillEnablementPolicy;
  enabled: boolean;
  health: SkillHealth;
  healthDetail: string | null;
  tags: string[];
  installedAt: string;
  updatedAt: string;
  checkedAt: string;
}

interface SkillLibrarySnapshot {
  catalogRevision: number;
  capabilities: SkillLibraryCapabilities;
  skills: SkillLibraryItem[];
}

interface SkillPreview {
  skillId: string;
  skillRevision: number;
  name: string;
  description: string;
  version: string;
  markdown: string | null;
}
```

The canonical store keeps preview fixture data in a registry keyed by Skill ID,
but `read()` returns only the library snapshot. `loadPreview` returns a detached
bounded projection and rechecks the target revision before returning.

`catalogRevision` changes only when import adds a Skill. Enable/disable changes
only the target Skill revision. Imports carry `expectedCatalogRevision`;
enablement and preview carry `expectedSkillRevision`.

## 3. Store and Service Transactions

### 3.1 Fixtures and canonical store

`createSkillLibraryFixture()` supplies original NonaCode examples covering:

- always-on builtin and user-controlled builtin Skills;
- enabled and disabled local Skills;
- ready, needs-attention, and invalid stored health;
- missing and long preview content;
- stable tags, timestamps, ordering, and an import candidate registry.

`MockSkillLibraryStore` owns catalog revision, ordered Skill state, preview and
import candidate registries, reset generation, one catalog import transaction,
and one active mutation per Skill. Enablement operations for different Skills
may overlap; a duplicate target operation fails atomically. Import serializes
catalog membership but does not lock unrelated enablement.

### 3.2 Operation matrix

| Action | Legal source | Success | Current failure |
|---|---|---|---|
| load | current generation | detached snapshot | caller may retain prior snapshot |
| enable | user-controlled + disabled + non-invalid + current revision | enabled, Skill revision +1 | prior Skill unchanged |
| disable | user-controlled + enabled + current revision | disabled, Skill revision +1 | prior Skill unchanged |
| preview | existing Skill + current revision | detached preview/no-content result | no new preview; prior matching preview may be retained |
| import | known deterministic candidate + current catalog revision + unique ID/name | append imported Skill, catalog +1 | prior library unchanged |

Transient enablement pending is hook-local; canonical state commits only once on
accepted completion. Reset replaces all fixture state and advances generation.
Completion requires matching generation, operation ID, target, and expected
revision.

The import path is transient service input. The Mock service reduces it to a
non-sensitive deterministic candidate selector, never stores or returns it, and
never includes it in events/errors. Unknown selections produce a typed generic
validation error without echoing the value. Safe retry remains hook-local only
and is cleared by service replacement or a newer import intent.

### 3.3 Scenario runtime operations

The service validates structural input before calling the runtime. Each
well-formed invocation logs exactly one operation-name-only event:

```text
skillLibrary.load
skillLibrary.enable
skillLibrary.disable
skillLibrary.preview
skillLibrary.import
```

Runtime delay/error injection occurs after current revision and lock validation.
IDs and timestamps used by successful import/enablement come only from
`ScenarioRuntime`. Runtime events include no business payload.

## 4. Controller, Hook, and UI Flow

### 4.1 Controller and hook

`SkillLibraryController` owns independent load, import, per-Skill mutation, and
preview epochs. It validates complete output and action/target/revision
correspondence. Obsolete success/failure resolves `null`; malformed current
output throws `IPC_ERROR`.

`useSkillLibraryState(service, directoryPort, active)` owns snapshot, selection,
filters, load/retained errors, per-Skill pending/error/safe retry, preview state,
import intent/pending/error/retry, and success feedback. Service replacement
immediately clears old projection, epochs, selection, preview, pending, errors,
retries, transient path intent, and feedback.

Leaving the Skills AppView cancels view reads/callbacks but does not cancel an
already accepted canonical enable/import operation. Returning reloads canonical
state. Selection survives refresh only while the stable ID remains present.

Directory selection is obtained before starting a service operation. Cancel is
a no-op. Once selected, the path remains only in hook memory for the current
import/retry and is never rendered. A service replacement clears it.

### 4.2 Skills surface

`SkillsLibraryView` uses a responsive master/detail layout:

- title, explicit Mock/session-only status, refresh, and Import action;
- search plus source/enablement/health filters;
- stable list rows with source, enablement, and health badges;
- valid empty-library and no-filter-match states;
- selected detail metadata and enable/disable action;
- stored status explanation with no active validation action;
- read-only preview tab/panel with loading, missing, retained error, and retry;
- local live feedback and operation errors.

At 1024x768 the layout may stack within the feature scroll container. Long
content wraps or scrolls locally. Controls have stable dimensions, accessible
names, visible focus, proper labels, disabled duplicate actions, and live
status/alert semantics.

## 5. Validation and Error Matrix

| Condition | Boundary result |
|---|---|
| malformed ID/name/version/text/tag/timestamp/capability/status/result | `VALIDATION_ERROR`; no canonical commit |
| stale catalog or Skill revision | `VALIDATION_ERROR`; refresh before retry |
| missing Skill | `NOT_FOUND` |
| mutate always-on Skill, enable invalid Skill, or repeat current enablement | `VALIDATION_ERROR`; prior Skill unchanged |
| concurrent second operation on same Skill | `VALIDATION_ERROR`; first remains current |
| duplicate imported ID/name or import already in progress | `VALIDATION_ERROR`; prior list unchanged |
| canceled directory selection | no service call and no UI error |
| unknown import selection | generic `VALIDATION_ERROR` without path echo |
| reset/replacement during delay | generation/epoch mismatch; no stale commit/UI overwrite |
| malformed/non-corresponding current service output | controller `IPC_ERROR` |
| selection/navigation changes during preview | obsolete callback resolves `null`; current UI untouched |

## 6. Compatibility, Spec, and Rollback

- Keep the existing `skills` AppView and Sidebar labels; remove only the
  placeholder implementation and its placeholder-specific tests.
- Do not modify Chat `$` references, context injection, Stage workflows, MCP,
  ClawHub, Settings, Dock, or backend code.
- Add `.trellis/spec/frontend/skill-library-contract.md` and update the frontend
  index plus only directly affected general frontend specs.
- The rollback unit is the single K01 feature commit. Canonical state is
  session-only, so no host or durable cleanup is required.

## 7. Verification Strategy

Domain/fixture/store/service/controller/hook/component/composition/AppShell tests
cover all statuses and sources, invariants/detachment, filters, enablement
legality/concurrency, preview correspondence/races, import cancellation/privacy/
duplicate/failure/retry/reset, service replacement, navigation, and unrelated-
domain non-interference.

Final gates include focused tests, hardcoding, full tests, production build,
task validation, `git diff --check`, Mock-backed Tauri debug no-bundle, and
Chrome evidence at 1440x900 and 1024x768.
