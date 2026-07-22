# Skill Library Frontend Contract

## 1. Scope / Trigger

Use this contract for the K01/K03 application-scoped Skill library domain/service
port, deterministic Mock fixture/store/service, controller/hook, view, and
AppShell composition. K01 owns listing, filters, stored health, simulated
enablement, detached preview, and private directory import. K03 adds create-only
authoring, active validation, revision-bound in-memory package artifacts,
confirmed safe deletion, and Library controls over typed workspace Stage
bindings.

K02 remains the sibling ClawHub browse/detail/install/update/conflict owner.
Stored Stage `skillIds` belong to A06/K03 Stage workflow state, not the global
Skill record. This boundary still excludes editing an existing authored Skill,
Chat `$` references/context injection, real `SkillsManager`, filesystem mutation,
host package/archive execution, persistence, network access, Tauri/Rust commands,
and IPC.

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

interface SkillLibraryCreateInput {
  action: 'create';
  expectedCatalogRevision: number;
  id: string;
  name: string;
  description: string;
  version: string;
  tags: string[];
  markdown: string;
}

interface SkillLibraryValidationInput {
  action: 'validate';
  skillId: string;
  expectedSkillRevision: number;
}

interface SkillValidationReport {
  skillId: string;
  skillRevision: number;
  status: 'valid' | 'warning' | 'invalid';
  checkedAt: string;
  diagnostics: Array<{
    severity: 'warning' | 'error';
    code: 'missing-heading' | 'missing-instructions' | 'fixture-warning' | 'fixture-invalid';
    message: string;
  }>;
}

interface SkillLibraryPackageInput {
  action: 'package';
  skillId: string;
  expectedSkillRevision: number;
  expectedPreviewRevision: number;
}

interface SkillPackageArtifact {
  artifactId: string;
  skillId: string;
  skillRevision: number;
  previewRevision: number;
  name: string;
  format: 'mock-skill-package';
  entryCount: number;
  byteCount: number;
  checksum: string;
  createdAt: string;
}

interface SkillLibraryDeleteInput {
  action: 'delete';
  skillId: string;
  expectedCatalogRevision: number;
  expectedSkillRevision: number;
}

interface SkillLibraryService {
  getCapabilities(): SkillLibraryCapabilities;
  load(): Promise<SkillLibrarySnapshot>;
  setEnablement(input: SkillLibraryEnablementInput): Promise<SkillLibraryEnablementResult>;
  loadPreview(input: SkillLibraryPreviewInput): Promise<SkillLibraryPreview>;
  importSkill(input: SkillLibraryImportInput): Promise<SkillLibraryImportResult>;
  createSkill(input: SkillLibraryCreateInput): Promise<SkillLibraryCreateResult>;
  validateSkill(input: SkillLibraryValidationInput): Promise<SkillLibraryValidationResult>;
  packageSkill(input: SkillLibraryPackageInput): Promise<SkillPackageArtifact>;
  deleteSkill(input: SkillLibraryDeleteInput): Promise<SkillLibraryDeleteResult>;
}
```

The capability literals are exactly Mock scenario, session-only persistence,
simulated enablement/import/authoring/validation, simulated-artifact packaging,
fixture preview, workspace-simulated Stage binding, disabled filesystem/network/
package execution, and application scope.

## 3. Contracts

### Canonical Library and Filtering

- Fixtures own all Skill identities, descriptions, versions, source, policy,
  health, timestamps, tags, order, preview content, and import candidates. React
  renders typed catalogs and never owns business arrays or translated-value
  comparisons.
- IDs/names/sort orders are unique. Collections and text are bounded. Always-on
  Skills are enabled; invalid Skills are disabled; ready health has no detail and
  non-ready health requires detail. Timestamps cannot precede installation.
- `catalogRevision` changes only when membership changes: K01 import, K02 new
  install, or K03 create/delete. Enable/disable, K02 update/replacement, and K03
  active validation change only the target Skill/preview revision. Packaging
  changes neither canonical revision.
- Search is trimmed/case-folded and matches name, description, version, and tags.
  Source, enablement, and health filters intersect without reordering canonical
  data. The filter option arrays and labels live in `skillLibrary.ts`.
- Fixture, store, service, controller, merge, and clone helpers return detached
  values including nested tags.

### Enablement and Preview Transactions

`MockSkillLibraryStore` owns one lock per Skill plus one shared membership lock.
K01 enablement, K02 update/replacement, and K03 validation serialize on the same
Skill ID. K01 directory import, K02 new install, and K03 create/delete serialize
on membership; delete also rejects an active target operation. Packaging uses a
versioned read capture and no lock. Different existing Skill IDs may still mutate
concurrently.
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

### Authoring, Validation, Packaging, and Deletion

Create validates the complete bounded draft before logging or taking membership
ownership. It rejects duplicate ID/name or stale catalog input atomically, then
appends one `local`, `user-controlled`, disabled Skill at revision 1 plus its
matching preview, increments catalog revision once, and selects it in the hook.
Cancel/Escape makes no service call. A failed create retains only one detached
draft for explicit retry in the current service epoch.

Active validation deterministically inspects the typed Skill/Markdown projection;
it does not parse or execute a real SKILL.md. The result carries one corresponding
report and atomically advances Skill/preview revision plus health/check metadata.
`invalid` disables a user-controlled Skill, `warning` maps to
`needs-attention`, and `valid` maps to `ready`. Reports are retained by Skill ID
only while `report.skillRevision` matches the current item.

Packaging requires current ready Skill and preview revisions plus non-null
Markdown. It returns a detached `mock-skill-package` artifact derived from those
revisions and stores it only in session memory for inspection. The UI must say
that no file, download, network, or package execution occurred. A later Skill or
preview revision makes the artifact stale and removes it from the selected
projection.

Delete first awaits `ConfirmPort`. Cancellation emits no Skill service event.
After confirmation, `MockSkillLibraryService` captures all initialized workspace
Stage revisions and references through `StageSkillBindingInspector`; any reference
blocks deletion with workspace/Stage records and no automatic unbind. The capture
is reasserted after delay, so Stage mutation/reset races roll back the membership
transaction. Successful deletion removes the user-controlled Skill, preview,
report, and artifact atomically, increments catalog revision once, and chooses a
stable next selection. Always-on/builtin protected targets are never deleted.

Every structurally valid service invocation logs exactly one operation name:

```text
skillLibrary.load
skillLibrary.enable
skillLibrary.disable
skillLibrary.preview
skillLibrary.import
skillLibrary.create
skillLibrary.validate
skillLibrary.package
skillLibrary.delete
```

Events contain no Skill identity/content/tag/path/error/fixture payload. Invalid
input logs no event. Reset increments the store generation and prevents delayed
transactions from committing into the replacement fixture.

### Controller, Hook, View, and Composition

`SkillLibraryController` owns independent load/preview/import/create epochs and
one current enable/validate/package/delete operation per Skill, with deletion also
participating in membership serialization. Current malformed or non-corresponding
output is `IPC_ERROR`; obsolete success and failure resolve `null`.

`useSkillLibraryState(service, directoryPort, active, externalRefreshVersion,
confirmPort)` stays mounted at AppShell scope. Leaving the Library tab cancels
visible reads, directory selection, and confirmation callbacks, but an accepted
canonical mutation may finish. Returning refreshes the store while retaining
current filters/selection when valid. Service replacement cancels all epochs and
immediately clears snapshot, selection, preview, reports, artifacts, filters,
pending/errors/retries, transient path/draft intent, version signal, and feedback.

A non-blocked K02 mutation advances `externalRefreshVersion`. Active Library
reloads immediately; inactive Library observes the shared store on activation.

The hook keeps load, preview, import, create, and per-target operation states
independent. A failed refresh retains a prior snapshot; failed preview/report/
artifact data is retained only while revisions match. Enable/validate/package/
delete retry stores only stable action/target intent; import path and create draft
remain detached hook-only retry input for the current service. Preview data is
mirrored in a ref so loading callbacks do not depend on `preview.data` identity
and cannot form a request effect loop. Import/create/validation/delete advance
`libraryMutationVersion`; packaging does not.

`SkillsLibraryView` is a bounded responsive master/detail surface with typed
filters, accessible selection, stored-status copy, legal enablement, read-only
preview/import, an inline create form, active report, simulated artifact metadata,
confirmed deletion, and current-workspace Stage controls. Empty and filtered-empty
states keep a create path. It renders independent loading, retained-error,
missing-preview, pending, failure, retry, stale binding, and success states. Long
dynamic content wraps or scrolls locally with no root horizontal overflow at
1440x900 or 1024x768.

`createAppServices` creates one fresh `MockSkillLibraryStore` per composition for
Mock, Tauri, and mixed configurations, injects it into K01/K03, K02, and A06, and
injects the Stage store back into `MockSkillLibraryService` only as a read-only
binding inspector. Skill membership remains application-scoped; Stage `skillIds`
remain workspace-scoped. Neither service silently mutates the other's store.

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
| Invalid/duplicate/stale create or another membership operation | `VALIDATION_ERROR`; no event for malformed input and no partial Skill/preview |
| Validation target stale/busy or deterministic invalid content | Reject stale/busy input, or atomically publish invalid report/health and disable only a user-controlled target |
| Package target invalid, stale, missing preview, or null Markdown | `VALIDATION_ERROR`/`NOT_FOUND`; no canonical revision change or artifact projection |
| Delete confirmation canceled | No delete service call, event, error, or mutation |
| Delete protected or bound target | `VALIDATION_ERROR`; references are shown and no automatic Stage cleanup occurs |
| Stage mutation/reset during delayed delete | Binding capture mismatch; roll back delete and retain the complete Skill projection |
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
- Good: create a disabled local Skill, validate it, inspect a session-only artifact,
  bind it differently in two workspaces, unbind it deliberately, then confirm and
  delete it without touching unrelated Skills or Stages.
- Base: load seven ordered fixture Skills, keep always-on items enabled, render
  a missing preview/no validation report explicitly, cancel directory/create/
  delete intent without error, and treat an unbound Skill as globally available.
- Bad: put Skill arrays in JSX, infer legality from Chinese labels, persist or
  echo a selected path, use ambient time/randomness/timers, treat a simulated
  artifact as a file, delete without confirmation/binding capture, edit Stage
  arrays in React, or add a fake Tauri command. K03 belongs in Library; K02 stays
  in the mounted sibling ClawHub panel.

## 6. Tests Required

- Domain/fixture/store tests assert bounds, invariants, catalogs/labels, filtering,
  clone detachment, catalog/per-Skill revisions, preview alignment, policy/health
  legality, per-target concurrency, import/registry membership serialization,
  K02 update/replacement and K03 validation sharing target locks, K03 create/delete
  sharing membership, validation/artifact correspondence, binding capture ordering/
  detachment/invalidation, privacy/duplicates, rollback, reset, and isolation.
- Service tests assert one operation-only event per well-formed call, no event for
  malformed input, runtime IDs/timestamps/delay/failure, sanitized imports,
  independent target operations, bound deletion rejection, Stage mutation/reset
  during delete, detached output, retry, and reset during delay.
- Controller/hook tests assert correspondence, independent epochs, stale success/
  failure suppression, retained data, single preview request per selection,
  directory/create/delete cancellation, confirmation epochs, report/artifact
  pruning, mutation signals, safe retries, navigation, and service replacement.
- View/AppShell/composition tests assert every UI state, policies, accessible
  controls/live regions, long-content containment, Mock/Tauri/mixed injection,
  authoring keyboard flow, report/artifact metadata, deletion protection, Stage
  bind/unbind/workspace isolation, canonical refresh in both directions, import
  privacy, state replacement, and unrelated-domain non-interference.
- Run the focused K01/K02/K03/A06 suite, `pnpm check:hardcoding`, `pnpm test --run`,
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

Wrong: delete globally and silently strip workspace bindings.

```typescript
skillStore.delete(skillId);
stageStore.removeSkillEverywhere(skillId);
```

Correct: capture the read-only Stage reference set, reject bound targets, and
reassert the capture immediately before the canonical membership commit.

```typescript
const bindings = stageStore.captureSkillBindings(input.skillId);
if (bindings.references.length > 0) throw boundSkillError(bindings.references);
await runtime.delay(90);
stageStore.assertSkillBindingCaptureCurrent(bindings);
return skillStore.completeDelete(transaction);
```

