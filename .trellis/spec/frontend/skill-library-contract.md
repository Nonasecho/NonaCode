# Skill Library Frontend Contract

## 1. Scope / Trigger

Use this contract for the K01 application-scoped Skill library domain/service
port, deterministic Mock fixture/store/service, controller/hook, view, and
AppShell composition. K01 owns library listing, text/source/enablement/health
filtering, stored health display, simulated enable/disable, detached read-only
preview, and simulated directory import for the current application session.

K01 does not own ClawHub browse/detail/install/update/conflicts (K02), Skill
creation/editing/active validation/packaging/deletion/Stage binding (K03), Chat
`$` references, context injection, real `SkillsManager`, filesystem mutation,
package execution, persistence, network access, Tauri/Rust commands, or IPC.

## 2. Signatures

```typescript
type SkillLibrarySource = 'builtin' | 'local' | 'imported' | 'clawhub';
type SkillLibraryHealth = 'ready' | 'needs-attention' | 'invalid';
type SkillLibraryEnablementPolicy = 'always-on' | 'user-controlled';
type SkillLibraryEnablementAction = 'enable' | 'disable';

interface SkillLibraryItem {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string;
  version: string;
  source: SkillLibrarySource;
  enablementPolicy: SkillLibraryEnablementPolicy;
  enabled: boolean;
  health: SkillLibraryHealth;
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

interface SkillLibraryPreview {
  skillId: string;
  skillRevision: number;
  name: string;
  description: string;
  version: string;
  markdown: string | null;
}

interface SkillLibraryEnablementInput {
  action: SkillLibraryEnablementAction;
  skillId: string;
  expectedSkillRevision: number;
}

interface SkillLibraryImportInput {
  action: 'import';
  expectedCatalogRevision: number;
  sourcePath: string;
}

interface SkillLibraryService {
  getCapabilities(): SkillLibraryCapabilities;
  load(): Promise<SkillLibrarySnapshot>;
  setEnablement(input: SkillLibraryEnablementInput): Promise<SkillLibraryEnablementResult>;
  loadPreview(input: SkillLibraryPreviewInput): Promise<SkillLibraryPreview>;
  importSkill(input: SkillLibraryImportInput): Promise<SkillLibraryImportResult>;
}
```

The capability literals are exactly Mock scenario, session-only persistence,
simulated enablement/import, fixture preview, disabled filesystem/network/package
execution, deferred authoring/Stage binding, status-only validation, and
application scope.

## 3. Contracts

### Canonical Library and Filtering

- Fixtures own all Skill identities, descriptions, versions, source, policy,
  health, timestamps, tags, order, preview content, and import candidates. React
  renders typed catalogs and never owns business arrays or translated-value
  comparisons.
- IDs/names/sort orders are unique. Collections and text are bounded. Always-on
  Skills are enabled; invalid Skills are disabled; ready health has no detail and
  non-ready health requires detail. Timestamps cannot precede installation.
- `catalogRevision` changes only when membership changes. Enable/disable changes
  only the target Skill `revision`; unrelated targets may mutate concurrently.
- Search is trimmed/case-folded and matches name, description, version, and tags.
  Source, enablement, and health filters intersect without reordering canonical
  data. The filter option arrays and labels live in `skillLibrary.ts`.
- Fixture, store, service, controller, merge, and clone helpers return detached
  values including nested tags.

### Enablement and Preview Transactions

`MockSkillLibraryStore` owns one lock per Skill plus one shared membership lock.
K01 enablement and K02 update/replacement serialize on the same Skill ID. K01
directory import and K02 new install serialize on membership. Different existing
Skill IDs may still mutate concurrently.
Enablement carries `expectedSkillRevision`, rejects missing/stale/duplicate/
illegal targets atomically, increments the target revision once, updates its
runtime timestamp, and advances the detached preview revision without changing
preview content or catalog revision.

Preview carries the selected Skill ID/revision and returns canonical manifest
metadata plus bounded Markdown source or `null`. It does not render executable
Markdown, edit content, or mutate state. The controller verifies ID/revision;
the hook additionally verifies name/description/version against the selected
item before projection.

### Import Privacy and Determinism

Directory selection occurs through `PlatformPort.directory.pickDirectory`
before a Skill service call. Cancellation is a no-op. The selected path is
transient operation input only: it may live in the current hook retry ref, but
must never enter canonical state, transactions, runtime events, returned
results, errors, notifications, success copy, DOM after success, task evidence,
or journals.

The Mock store maps only a known deterministic leaf key to a fixture candidate.
Unknown selections fail with generic copy that does not echo the path. Import
carries `expectedCatalogRevision`, serializes membership changes, rechecks
candidate/name/ID uniqueness before commit, creates its ID/timestamps only from
`ScenarioRuntime`, starts disabled at Skill revision 1, and increments catalog
revision once. It performs no directory read/write or package work.

Every structurally valid service invocation logs exactly one operation name:

```text
skillLibrary.load
skillLibrary.enable
skillLibrary.disable
skillLibrary.preview
skillLibrary.import
```

Events contain no Skill identity/content/tag/path/error/fixture payload. Invalid
input logs no event. Reset increments the store generation and prevents delayed
transactions from committing into the replacement fixture.

### Controller, Hook, View, and Composition

`SkillLibraryController` owns independent load/preview/import epochs and one
enablement epoch per Skill. Current malformed or non-corresponding output is
`IPC_ERROR`; obsolete success and failure resolve `null`.

`useSkillLibraryState(service, directoryPort, active, externalRefreshVersion)`
stays mounted at AppShell scope. Leaving the Library tab cancels visible reads and directory selection callbacks,
but an accepted canonical enable/import may finish. Returning refreshes the
store while retaining current filters/selection when valid. Service replacement
cancels all epochs and immediately clears snapshot, selection, preview, filters,
pending/errors/retries, transient path intent, and feedback.

A non-blocked K02 mutation advances `externalRefreshVersion`. Active Library
reloads immediately; inactive Library observes the shared store on activation.

The hook keeps load, preview, import, and per-target operation states independent.
A failed refresh retains a prior snapshot; a failed preview retains only matching
selected data; enablement retry stores only target/action; import retry stores the
path only in hook memory for the current service. Preview data is mirrored in a
ref so loading callbacks do not depend on `preview.data` identity and cannot form
a request effect loop.

`SkillsLibraryView` is a bounded responsive master/detail surface with typed
filters, accessible list selection, stored-status copy, legal enablement action,
read-only source preview, import/refresh, live feedback, and explicit loading,
empty, no-match, retained-error, missing-preview, pending, failure, and retry
states. Long dynamic content wraps or scrolls locally with no root horizontal
overflow at 1440x900 or 1024x768.

`createAppServices` creates one fresh `MockSkillLibraryStore` per composition for
Mock, Tauri, and mixed configurations, then injects it into both K01 and K02 Mock
services. The library is independent of workspace and every other product store,
but is the explicit canonical boundary shared with ClawHub.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Invalid ID/text/version/tag/timestamp/capability/status/order/result shape | Reject before canonical commit; current controller output becomes `IPC_ERROR` |
| Always-on mutation, enabling invalid Skill, or requesting current state | `VALIDATION_ERROR`; target and preview remain unchanged |
| Missing Skill/preview | `NOT_FOUND`; prior matching UI data may be retained |
| Stale Skill revision or second operation on the same Skill | `VALIDATION_ERROR`; first transaction remains authoritative |
| Different Skill operations overlap | Both may complete independently; catalog revision remains unchanged |
| Stale catalog revision, duplicate import, or another import in progress | Generic atomic `VALIDATION_ERROR`; library remains unchanged |
| Unknown directory candidate | Generic `VALIDATION_ERROR` without path echo or service delay |
| Directory cancellation | No Skill service call and no error |
| Injected import failure | Roll back import lock, return sanitized path-free error, retain library, allow explicit retry |
| Reset or service replacement during delayed work | Generation/epoch mismatch suppresses stale commit or projection as applicable |
| Selection/navigation changes during preview | Obsolete callback resolves `null`; current preview remains authoritative |

## 5. Good / Base / Bad Cases

- Good: search and filter fixture Skills, inspect stored health and Markdown
  source, enable two unrelated eligible Skills concurrently, and preserve each
  independent revision.
- Good: choose a known Mock directory, import once, show path-free success,
  reject a duplicate, navigate away/back, and keep unrelated services untouched.
- Good: retain data after refresh/preview failure, explicitly retry, then replace
  the service and immediately clear all old projection and retry intent.
- Base: load seven ordered fixture Skills, keep always-on items enabled, render
  a missing preview explicitly, and cancel the directory picker without error.
- Bad: put Skill arrays in JSX, infer legality from Chinese labels, persist or
  echo a selected path, use ambient time/randomness/timers, run active validation,
  add a fake Tauri command, or put K02/K03 controls inside `SkillsLibraryView`.
  K02 belongs in the mounted sibling ClawHub panel.

## 6. Tests Required

- Domain/fixture/store tests assert bounds, invariants, catalogs/labels, filtering,
  clone detachment, catalog/per-Skill revisions, preview alignment, policy/health
  legality, per-target concurrency, import/registry membership serialization,
  K02 update/replacement sharing the enablement lock, privacy/duplicates,
  rollback, reset generation, and instance isolation.
- Service tests assert one operation-only event per well-formed call, no event for
  malformed input, runtime IDs/timestamps/delay/failure, sanitized imports,
  independent target operations, detached output, retry, and reset during delay.
- Controller/hook tests assert correspondence, independent epochs, stale success/
  failure suppression, retained data, single preview request per selection,
  directory cancellation, safe retries, navigation, and service replacement.
- View/AppShell/composition tests assert every UI state, policies, accessible
  controls/live regions, long-content containment, Mock/Tauri/mixed injection,
  expanded/collapsed navigation, state restoration/replacement, import privacy,
  and unrelated-domain non-interference.
- Run the focused K01 suite, `pnpm check:hardcoding`, `pnpm test --run`,
  `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug
  build, and current-worktree browser checks at 1440x900 and 1024x768.

## 7. Wrong vs Correct

Wrong: keep the selected path or mutate a JSX-owned Skill array.

```typescript
setLastImportPath(sourcePath);
setSkills((current) => [...current, importedFixture]);
setMessage(`Imported from ${sourcePath}`);
```

Correct: keep the path only in the active hook operation and merge a validated,
path-free service result into a complete detached snapshot.

```typescript
const input = createSkillLibraryImportInput(sourcePath, snapshot.catalogRevision);
const result = await controller.importSkill(input);
if (result && serviceEpochRef.current === serviceEpoch) {
  applySnapshot(mergeSkillLibraryImportResult(snapshotRef.current, result), result.skill.id);
  importRetryPathRef.current = null;
}
```

