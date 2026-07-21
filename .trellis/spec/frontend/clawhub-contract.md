# ClawHub Frontend Contract

## 1. Scope / Trigger

Use this contract for the K02 application-scoped Mock ClawHub domain, service
port, fixture/store/service/controller/hook/view stack, the Skills workspace
tabs, and the internal registry transactions shared with the K01 Skill library.

K02 owns bounded catalog search/sort/detail, version selection, simulated install
and update, and explicit conflict policies. K01 remains the only installed-Skill
owner. K03 owns authoring, active validation, packaging, deletion, and Stage
binding. Real registry/network access, package download or execution, filesystem
backup/overwrite, persistence, IPC, Tauri, Rust, and database work are excluded.

## 2. Signatures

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
type ClawHubConflictResolution =
  | 'none'
  | 'conflict-blocked'
  | 'protected-blocked'
  | 'backup-recorded'
  | 'overwrite-confirmed';

interface ClawHubMutationInput {
  action: ClawHubMutationAction;
  entryId: string;
  targetVersion: string;
  conflictPolicy: ClawHubConflictPolicy;
  expectedCatalogRevision: number;
  expectedLibraryCatalogRevision: number;
  expectedInstalledSkillId: string | null;
  expectedInstalledSkillRevision: number | null;
}

interface ClawHubService {
  getCapabilities(): ClawHubCapabilities;
  browse(input: ClawHubBrowseInput): Promise<ClawHubBrowseResult>;
  loadDetail(input: ClawHubDetailInput): Promise<ClawHubDetail>;
  mutate(input: ClawHubMutationInput): Promise<ClawHubMutationResult>;
}
```

Browse results carry ClawHub `catalogRevision`, K01
`libraryCatalogRevision`, the normalized query/sort, a bounded complete entry
list, `hasMore: false`, and `nextCursor: null`. Detail carries the same two
revisions, one corresponding projected entry, bounded description, and detached
Markdown. Mutation output carries the action/policy/version/revisions, projected
entry, outcome/resolution, and nullable canonical Skill/preview.

Capabilities are exactly fixture catalog/detail, simulated install/update/
conflict, canonical Skill-library sync, session-only persistence, disabled
network/filesystem/package execution, bounded-complete pagination, and
application scope.

## 3. Contracts

### Catalog, Search, Detail, and Projection

- Fixtures own stable entry IDs/slugs, unique order, publisher, summary, tags,
  semantic versions, latest version, timestamp, downloads, and detached detail.
- Search trims and case-folds name, slug, publisher, summary, and tags. Sorts use
  deterministic `sortOrder` and ID fallbacks. There is no cursor or load-more.
- Installed state is derived by normalized Skill name on every read. The ClawHub
  store must not retain an installed flag or a second library snapshot.
- No name match is `not-installed`. A `clawhub` source at the latest version is
  `installed`; an older one is `update-available`. A non-ClawHub same-name Skill
  is `conflict`, or `protected-conflict` when its policy is `always-on`.
- Browse/detail/fixture/service/controller results are detached, including nested
  tags and version arrays.

### Canonical Registry Transactions

`createAppServices` constructs one fresh `MockSkillLibraryStore` and injects it
into both `MockSkillLibraryService` and `MockClawHubService` in Mock, Tauri, and
mixed configurations. No public ClawHub command is added to
`SkillLibraryService`.

- A new install shares the K01 membership lock with directory import. It appends
  one disabled, ready, user-controlled `clawhub` Skill and preview, starts the
  Skill at revision 1, and increments library catalog revision once.
- Update and replacement share the target's lock with K01 enablement. Update
  preserves stable ID, installed timestamp, enablement policy/intent, and catalog
  revision while advancing only that Skill/preview revision. Replacement
  preserves stable ID and catalog membership, converts the target to `clawhub`,
  user-controlled, disabled, and advances its revision once.
- Different existing Skill IDs may mutate concurrently. The controller rejects a
  second same-entry mutation before the service call, so the first operation
  remains authoritative.
- `fail` and protected conflicts return `blocked` without a registry transaction.
  `backup` records only `backup-recorded`; it creates no path or archive.
  `overwrite` calls `ConfirmPort` before the mutation service, and cancellation
  emits no mutation event.
- Registry commit and ClawHub result completion are one synchronous section after
  the final runtime delay/revision checks. `MockClawHubService` always constructs
  its ClawHub store from the same injected Skill store.

### Determinism, Hook, and Composition

`ScenarioRuntime` is the only source of operation IDs, generated Skill IDs,
timestamps, delay, injected failure, reset generation, and events. Every
structurally valid invocation emits exactly one operation-name-only event:

```text
clawHub.browse
clawHub.detail
clawHub.install
clawHub.update
```

Events contain no query, entry/Skill identity, slug, publisher, version, policy,
tags, Markdown, result, or error content. Structurally invalid input emits none.

`ClawHubController` owns independent browse/detail epochs and one current
mutation per entry. `useClawHubState(service, confirmPort, active)` retains safe
query/sort/selection/version/policy intent, independent read and per-entry error
state, and `libraryMutationVersion`. Leaving the ClawHub tab cancels visible reads
but not an accepted canonical mutation. A non-blocked completion increments the
library signal even while inactive; visible ClawHub projection updates only when
current and active.

`useSkillLibraryState(service, directoryPort, active, externalRefreshVersion)`
reloads immediately when Library is active. If Library is inactive, its normal
activation reload observes the canonical store. Both Skills panels remain
mounted, so local intent survives tab/view navigation. Service replacement clears
only the replaced projection and its pending/error/retry intent.

`MockClawHubService.reset()` invalidates ClawHub reads/mutations and rolls back an
unfinished registry transaction through the mutation catch path. It does not
reset the K01-owned Skill library; a composition-wide fixture reset must reset
the canonical K01 owner explicitly.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Invalid ID/query/sort/version/policy/revision/result shape | `VALIDATION_ERROR` before service event, or current controller output becomes `IPC_ERROR` |
| Unknown entry/detail/version or missing Skill target | `NOT_FOUND`; no canonical commit |
| Stale ClawHub catalog or K01 catalog/Skill revision | `VALIDATION_ERROR`; refresh before retry |
| Same entry, membership lock, or same Skill lock already active | `VALIDATION_ERROR`; first transaction remains authoritative |
| Same-version/older update or action/status mismatch | `VALIDATION_ERROR`; prior library remains unchanged |
| Conflict with `fail` | `blocked` + `conflict-blocked`; no Skill/preview mutation |
| Protected conflict with any policy | `blocked` + `protected-blocked`; no Skill/preview mutation |
| Overwrite confirmation canceled | No service call, event, error, or canonical mutation |
| Injected failure before commit | Both locks roll back; prior catalog/detail/library remain; explicit retry is allowed |
| Reset/service replacement during delayed work | Generation/epoch rejection suppresses stale commit or projection |
| Browse/detail/mutation output mismatch | Current controller rejects with `IPC_ERROR`; obsolete output resolves `null` |

## 5. Good / Base / Bad Cases

- Good: install a selected Context Lens version, return to Library, and observe
  one disabled ready ClawHub Skill and matching preview from the shared store.
- Good: update the always-on installed Planning Compass in place while preserving
  its stable ID, installed timestamp, enablement policy, and enabled intent.
- Good: resolve Release Notes with simulated backup, cancel then confirm an
  overwrite, block Long Context Atlas, and keep all paths/content out of events.
- Base: browse six deterministic entries covering every install state, inspect
  detached detail, and keep search/sort/version/policy intent across navigation.
- Bad: persist installed flags in ClawHub, construct a second Skill array in
  React, reset K01 from a ClawHub-only replacement, echo business data in events,
  claim a backup file, or perform network/filesystem/package work.

## 6. Tests Required

- Domain/fixture tests assert bounds, unique identities/order, semantic versions,
  search/sorts, all five projections, cloning, merge, long detail, and no URL or
  package-execution claims.
- Store tests assert browse/detail detachment, install/update/replace/blocked
  results, membership/per-Skill locks, stable IDs, revisions, rollback, reset,
  and shared-store isolation.
- Service tests assert operation-only events, no event for malformed input,
  runtime IDs/time/delay/failure, canonical correspondence, retry, delayed reset,
  and no partial Skill commit.
- Controller/hook tests assert output correspondence, independent epochs,
  first-authoritative same-entry concurrency, retained reads, detail library
  revision refresh, confirmation cancel, safe retry, navigation completion,
  service replacement, and library signal behavior.
- View/workspace/AppShell/composition tests assert accessible search/sort/list/tab
  keyboard behavior, every async state, mounted panels, K01 refresh, Mock/Tauri/
  mixed shared-store composition, unrelated-domain isolation, long local overflow,
  and current-worktree browser checks at 1440x900 and 1024x768.
- Run focused tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, task
  validation, `git diff --check`, and Mock-backed Tauri debug build.

## 7. Wrong vs Correct

Wrong: create independent installed state for K02.

```typescript
const skillLibrary = new MockSkillLibraryStore();
const clawHub = new MockClawHubService(runtime); // owns another Skill store
setEntries((entries) => entries.map((entry) => ({ ...entry, installed: true })));
```

Correct: inject one canonical store and derive every ClawHub projection from it.

```typescript
const skillLibraryStore = new MockSkillLibraryStore();
const skillLibrary = new MockSkillLibraryService(runtime, skillLibraryStore);
const clawHub = new MockClawHubService(runtime, skillLibraryStore);

const browse = await clawHub.browse(createClawHubBrowseInput(query, sort));
// browse entries project current K01 source/version/revision state.
```
