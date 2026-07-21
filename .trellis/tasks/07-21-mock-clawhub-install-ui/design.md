# Technical Design: Mock ClawHub Install Flows

## 1. Architecture and Ownership

K02 adds a second panel to the existing Skills application surface while K01
remains the only installed-library owner:

```text
SkillsWorkspaceView
  |-- SkillsLibraryView -> useSkillLibraryState -> SkillLibraryService
  `-- ClawHubView -> useClawHubState -> ClawHubController
                                     -> MockClawHubService
                                        |-- MockClawHubStore
                                        `-- MockSkillLibraryStore (shared with K01)
```

`createAppServices` constructs one `MockSkillLibraryStore`, injects it into both
Mock services, and exposes only typed service ports to React. The ClawHub store
owns immutable catalog/detail fixtures plus operation generations/locks. The
Skill store owns installed membership, per-Skill revisions, metadata, previews,
and cross-feature transaction locks.

No network client, package manager, filesystem adapter, Tauri command, IPC DTO,
Rust code, database, or persistence layer is added.

## 2. Domain Contracts

### 2.1 Catalog and projections

`src/domain/clawHub.ts` owns bounds, exhaustive unions, typed sort/policy options,
input/result validation, semantic-version comparison, filtering/sorting,
detached cloning, correspondence checks, merge helpers, and presentation labels.

```typescript
type ClawHubSort = 'relevance' | 'recent' | 'downloads' | 'name';
type ClawHubInstallStatus =
  | 'not-installed'
  | 'installed'
  | 'update-available'
  | 'conflict'
  | 'protected-conflict';
type ClawHubConflictPolicy = 'fail' | 'backup' | 'overwrite';
type ClawHubMutationAction = 'install' | 'update';
type ClawHubMutationOutcome = 'installed' | 'updated' | 'replaced' | 'blocked';

interface ClawHubCatalogEntry {
  id: string;
  sortOrder: number;
  slug: string;
  name: string;
  publisher: string;
  summary: string;
  tags: string[];
  versions: string[];
  latestVersion: string;
  updatedAt: string;
  downloads: number;
}

interface ClawHubEntryProjection extends ClawHubCatalogEntry {
  installStatus: ClawHubInstallStatus;
  installedSkillId: string | null;
  installedSkillRevision: number | null;
  installedVersion: string | null;
  conflictReason: string | null;
}
```

Browse results carry the fixture catalog revision, current Skill library catalog
revision, normalized query/sort, complete bounded entries, and no cursor. Detail
adds bounded description/Markdown and repeats the exact projected entry.

### 2.2 Service boundary

```typescript
interface ClawHubService {
  getCapabilities(): ClawHubCapabilities;
  browse(input: ClawHubBrowseInput): Promise<ClawHubBrowseResult>;
  loadDetail(input: ClawHubDetailInput): Promise<ClawHubDetail>;
  mutate(input: ClawHubMutationInput): Promise<ClawHubMutationResult>;
}
```

Mutation input carries action, entry ID, target version, conflict policy,
expected catalog revision, expected Skill library catalog revision, and nullable
expected installed Skill ID/revision. The domain validates legal combinations
before the Mock service logs an event.

## 3. Canonical Projection and Transactions

### 3.1 Installation-state derivation

The ClawHub store never persists `installed` flags. On browse/detail it joins a
fixture entry to the current K01 snapshot by normalized Skill name:

| Library match | Derived state |
|---|---|
| none | `not-installed` |
| source `clawhub`, same/latest version | `installed` |
| source `clawhub`, older version | `update-available` |
| non-ClawHub, user-controlled | `conflict` |
| always-on | `protected-conflict` |

This makes K01 load/import/reset authoritative. Fixture catalog ordering and
detail content remain immutable and detached.

### 3.2 Shared Skill-store locks

`MockSkillLibraryStore` generalizes its existing locks without exposing K02 to
React:

- one membership transaction shared by directory import and new ClawHub install;
- one active mutation per Skill shared by enablement and ClawHub update/replace;
- different existing Skill IDs may mutate concurrently;
- reset advances generation and clears every transaction.

An internal validated registry candidate contains only the selected catalog
metadata/preview. New install appends one `source: 'clawhub'` item, disabled at
revision 1, and increments catalog revision. Update preserves ID, installedAt,
enablement, and catalog revision while incrementing Skill/preview revision.
Conflict replacement preserves ID, sets source to `clawhub`, resets timestamps,
disables the item, and increments only its Skill revision.

### 3.3 Operation flow

```text
validate input -> log one operation name -> begin ClawHub lock ->
begin Skill membership/per-ID transaction -> ScenarioRuntime failure/delay ->
revalidate both generations/revisions -> commit Skill + preview once ->
release ClawHub lock -> return detached correspondence-checked result
```

`fail` conflict returns `blocked` before a Skill transaction. `backup` returns a
path-free `backup-recorded` resolution after canonical replacement but creates no
backup. The hook obtains confirmation before an `overwrite` service call, so
cancel emits no operation event.

## 4. Controller, Hook, and UI

### 4.1 Controller and hook

`ClawHubController` owns independent browse/detail epochs and one mutation epoch
per entry. Current malformed/non-corresponding output is `IPC_ERROR`; obsolete
success/failure resolves `null`.

`useClawHubState(service, confirmPort, active)` owns query/sort, browse result,
selection/detail, retained errors, target version, conflict policy, per-entry
pending/error/retry, feedback, and `libraryMutationVersion`.

Leaving ClawHub cancels reads but not an accepted canonical mutation. A current
service success always increments `libraryMutationVersion`, even when the panel
is inactive; visible projection/feedback is applied only while current/active.
Service replacement clears all projection and intent immediately.

`useSkillLibraryState` accepts the mutation version as an external refresh key.
If Library is active it reloads immediately; otherwise normal activation reload
observes the shared store.

### 4.2 Skills workspace

`SkillsWorkspaceView` uses accessible arrow-key tabs and keeps both panels
mounted. `Library` retains K01 behavior. `ClawHub` is a bounded master/detail
workspace with search, typed sort, entry rows, status, version selection,
conflict policy, install/update action, confirmation, read-only Markdown source,
and explicit async states.

Long catalog/detail content wraps or scrolls locally. At 1024x768 the master and
detail panes may narrow or stack without causing root overflow.

## 5. Validation and Error Matrix

| Condition | Boundary result |
|---|---|
| malformed ID/slug/text/version/tag/timestamp/count/capability/result | `VALIDATION_ERROR`; no event or canonical commit |
| unknown entry/version or missing Skill target | `NOT_FOUND` |
| stale catalog/library/Skill revision | `VALIDATION_ERROR`; refresh before retry |
| same entry or same Skill already mutating | `VALIDATION_ERROR`; first remains authoritative |
| new install while K01 import owns membership | `VALIDATION_ERROR`; no partial membership |
| same-version or illegal install/update status | `VALIDATION_ERROR`; prior library unchanged |
| resolvable conflict + `fail` | detached `blocked`; no Skill mutation |
| protected conflict + any policy | detached `blocked`; no Skill mutation |
| overwrite confirmation canceled | no service call/event/error |
| injected current failure | both locks roll back; prior browse/detail/library retained; safe retry |
| reset/replacement during delay | generation/epoch rejection; no stale projection/commit |
| browse/detail/mutation output mismatch | current controller rejects as `IPC_ERROR` |

## 6. Compatibility, Specs, and Rollback

- Preserve the `skills` AppView, Sidebar label, K01 controls, and unrelated
  service state. Replace direct K01 rendering only with the workspace wrapper.
- Extend K01 source typing to `clawhub` and its store's internal transaction API;
  do not add ClawHub commands to `SkillLibraryService`.
- Add `.trellis/spec/frontend/clawhub-contract.md` and update only directly
  affected frontend indexes/guidelines plus the K01 contract.
- Rollback is the single K02 feature commit. Session-only state requires no host,
  package, filesystem, database, or durable cleanup.

## 7. Verification Strategy

Domain/fixture/store/service/controller/hook/view/workspace/composition/AppShell
tests cover bounds, detached data, search/sorts, details, derived statuses,
install/update/replace, conflict policies, confirmation cancel, shared locks,
revisions, failures/retries, reset/replacement, navigation completion, K01 refresh,
and unrelated-domain isolation.

Final gates include focused tests, hardcoding, full tests, production build, task
validation, `git diff --check`, Mock-backed Tauri debug no-bundle, and current-
worktree Chrome evidence at 1440x900 and 1024x768.
