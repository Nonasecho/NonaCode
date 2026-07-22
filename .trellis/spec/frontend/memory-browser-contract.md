# Memory Browser And Mutation Contract

## 1. Scope / Trigger

Read this contract before changing the Y01/Y02 Memory domain models, fixtures,
store, read or mutation service, controllers, hook, view, Sidebar route, or
AppShell composition.

Y01 provides deterministic workspace-aware browse/read. Y02 adds Mock-only
create/update/delete/accept and authored `conflicts-with` relationships through a
separate mutation port over the same canonical store. Y03 Organizer/quota/history/
apply/clear behavior is specified separately in `memory-organizer-contract.md`.
Y01/Y02 do not own extraction, persistence, Markdown files, SQLite/FTS, Rust,
Tauri IPC, Chat history, context compaction, or Pipeline Ledger records.

The ownership chain is:

```text
MemoryBrowserView (component-local create/edit drafts)
  -> useMemoryBrowserState
    -> MemoryBrowserController -> MemoryBrowserService -> MockMemoryBrowserService
    -> MemoryMutationController -> MemoryMutationService -> MockMemoryMutationService
    -> ConfirmPort (delete confirmation)
      -> one shared MockMemoryStore -> deterministic Memory fixtures
```

Application composition also injects this store into the independent Y03
`MemoryOrganizerService`; Y01/Y02 public ports do not widen for Organizer methods.

## 2. Signatures

The original replaceable public port stays read-only. Y02 adds, rather than
widens it, with a separate mutation port:

```typescript
export interface MemoryBrowserService {
  browse(input: MemoryBrowseInput): Promise<MemoryBrowsePage>;
  read(input: MemoryReadInput): Promise<MemoryDetail>;
}

export interface MemoryMutationService {
  create(input: MemoryCreateInput): Promise<MemoryCreateResult>;
  update(input: MemoryUpdateInput): Promise<MemoryUpdateResult>;
  delete(input: MemoryDeleteInput): Promise<MemoryDeleteResult>;
  accept(input: MemoryAcceptInput): Promise<MemoryAcceptResult>;
}
```

The AppShell-owned hook is:

```typescript
useMemoryBrowserState(
  service: MemoryBrowserService,
  mutationService: MemoryMutationService,
  workspacePath: string | null,
  active: boolean,
  confirmPort: ConfirmPort,
): MemoryBrowserState
```

`MemoryBrowserState` exposes browse/detail intent and projection, mutation
action/target pending state, mutation error/action, exact retry availability,
success feedback, `draftResetVersion`, and typed create/update/accept/delete/retry
commands. `AppServices.memoryBrowser` and `AppServices.memoryMutation` are
separate ports, but application composition constructs both with the same
`MockMemoryStore`.

Stable domain values include:

```typescript
type MemoryScope = 'global' | 'project';
type MemoryType = 'user' | 'feedback' | 'project' | 'reference' | 'daily';
type MemoryWritableType = 'user' | 'feedback' | 'project' | 'reference';
type MemoryConfidence = 'low' | 'medium' | 'high';
type MemoryReviewStatus = 'reviewed' | 'unreviewed';
type MemoryRelationKind = 'supersedes' | 'conflicts-with';
type MemoryScopeFilter = 'all' | MemoryScope;
type MemoryTypeFilter = 'all' | MemoryType;
```

## 3. Contracts

### 3.1 Browse Input And Result

- `workspacePath` is a non-empty, trimmed opaque identity up to 512 characters.
- `query` is trimmed, whitespace-collapsed, case-folded, and at most 200
  characters. Scope and type filters intersect.
- `cursor` is `null` or an opaque `<catalogRevision>:<offset>` token. Limit is
  1-50 and defaults to 20. Create/delete invalidates every older cursor.
- Results echo workspace, normalized query, filters, and current positive
  `catalogRevision`. Items are unique, visible, filter-compatible, detached, and
  stably ordered.
- Search checks slug, description, aliases, body, and source quote. A search row
  carries one bounded plain-text match; an unfiltered row carries `match: null`.
- A page has at most the requested limit. A non-final page is non-empty and has
  the exact advancing cursor; a final page has `nextCursor: null`.

### 3.2 Workspace And Relation Visibility

```typescript
visible = memory.scope === 'global'
  || memory.workspacePath === requestedWorkspacePath;
```

Project Memory from another workspace is never listed or read. An available
relation must be visible everywhere its source is visible:

- global -> global is allowed;
- project -> global is allowed;
- project -> same-project is allowed;
- global -> project and cross-project are forbidden.

Unavailable targets use `availability: 'missing'` and `targetId: null`. They keep
kind, slug, and descriptive trace, render in detail, and never become navigation
controls. Relation draft identity is `kind:targetSlug`; duplicates and self-links
are invalid.

### 3.3 Mutation Inputs And Effects

- Every entry has positive `revision` and `reviewStatus`; every browse result has
  the store-wide positive `catalogRevision`.
- Create requires expected catalog revision. It accepts only writable types,
  validates/normalizes slug, content, confidence evidence, aliases, and relation
  drafts, requires a globally unique slug, creates revision 1 as `reviewed`, and
  increments catalog revision exactly once. Global entries have no workspace;
  project entries use the active workspace.
- Update requires memory ID and expected entry revision. It replaces only
  description, body, confidence, source quote, reasoning, aliases, and the
  complete relation draft set. It preserves ID, slug, scope, workspace, type, and
  created time, then increments target revision exactly once.
- Accept requires expected entry revision and an `unreviewed` target. It changes
  only review/update metadata and target revision. It is not conflict resolution
  and does not change catalog revision.
- Delete requires expected catalog and entry revisions plus explicit confirmation.
  It removes one member, increments catalog revision once, and atomically converts
  every inbound available relation to a missing trace. Changed inbound sources get
  new entry revisions; hidden source identities never enter the delete result.
- Create/update may add only resolvable visible relation targets. Update may retain
  or remove existing missing and non-conflict relations. The store never creates
  reciprocal conflicts, chooses a winner, merges content, or changes review state
  because of a conflict.
- `daily` remains append-only and cannot enter ordinary create/update UI.

### 3.4 Canonical Store And Service Transactions

`MockMemoryStore` owns the entry set, catalog revision, reset generation, one
membership lock, per-target locks, and detached active transactions.

Each mutation follows:

```text
validate and clone input
  -> capture store generation and begin transaction/locks
  -> deterministic scenario delay or injected failure
  -> revalidate generation/revisions/dependencies
  -> validate one complete next state and assign it
  -> rollback matching transaction on every failure
```

- Create/delete serialize membership. Update/accept/delete serialize every
  affected target so an inbound trace or description refresh cannot be lost.
- Reset advances generation, clears active locks, reloads fixtures, and prevents
  any delayed old-generation completion even when visible revisions repeat.
- Mock services clone public inputs/results and log only `memory.*` operation
  names. Authored content is absent from runtime events and generic notifications.
- No optimistic canonical projection is allowed. After service success, the hook
  reconciles through `MemoryBrowserService` browse/read.

### 3.5 State, Retry, And Race Semantics

- AppShell keeps the Memory view mounted and hidden during temporary navigation.
  Leaving cancels visible callbacks but preserves same-workspace query, filters,
  page, selection, detail, and component-local editor draft. Returning refreshes
  the committed intent.
- Workspace or either service identity replacement cancels both controllers,
  clears projections/refs/pending/errors/retries synchronously, advances
  `draftResetVersion`, and loads the replacement only when active.
- A new browse invalidates prior browse and detail work; a new detail read
  invalidates only prior detail work. Stale success and failure project nothing.
- Failed initial browse has focused retry. Failed refresh retains valid data and
  exact browse input. Detail error never removes the list.
- One global mutation token rejects conflicting writes while safe browsing remains
  usable. Projection cancellation does not revoke a mutation already accepted by
  the service.
- Create/update retain no generic retry input because their authored content stays
  in the mounted dialog for explicit resubmission.
- Accept/delete retain an exact descriptor only for a non-`AppError` runtime
  exception or `NETWORK_ERROR | IPC_ERROR | UNKNOWN_ERROR`. Validation, stale
  revision, and not-found failures never retain mutation retry. Revision/service/
  workspace mismatch discards rather than rewrites an exact retry.
- If a mutation commits but browse/read reconciliation fails, keep the committed
  success and expose browse/detail retry only. Never replay the mutation.
- Application scenario reset must replace both Memory service identities.
  `ScenarioRuntime.reset()` alone is not a React state notification.

### 3.6 View Contract

- Memory is a first-class expanded/collapsed Sidebar destination and a bounded
  master/detail work surface with local scroll, `min-width: 0`, and
  `min-height: 0`. Root horizontal overflow is forbidden.
- Domain catalogs own filter/write options and labels. Components never compare
  translated text to infer behavior or define business option arrays.
- Rows are buttons with listbox option semantics, selected state, one roving tab
  stop, visible focus, and ArrowUp/ArrowDown/Home/End navigation.
- Header exposes create. Selected detail exposes edit/delete and accept only while
  unreviewed. Pending controls have stable dimensions and lock only conflicting
  actions.
- Create/edit share one labelled, focus-contained modal. Edit renders identity as
  fixed metadata. Escape closes only while idle; Tab loops; close restores the
  opener. Success clears the draft, while failure preserves it.
- Conflict checkboxes show only legal visible targets and do not imply winner,
  merge, reject, or accept semantics. Missing relations remain descriptive only.
- Scope, type, review, confidence, evidence, aliases, body, timestamps, relations,
  errors, and long paths/slugs wrap or scroll locally at 1024x768 and 1440x900.
- Browse mode exposes no Organizer, quota, clear-store, persistence, host execution,
  conflict resolution, bulk mutation, trash, or restore control. The mounted Memory
  workspace owns the `Browse | Organizer` mode switch; Organizer controls follow
  `memory-organizer-contract.md` and do not widen the Browser/Mutation ports.

## 4. Validation & Error Matrix

| Condition | Boundary | Required result |
|---|---|---|
| Invalid workspace/query/filter/cursor/limit | Domain input factory | `VALIDATION_ERROR` before service work |
| Malformed fixture, duplicate ID/slug, invalid available relation | Store construction | Throw before exposing the store |
| Cursor catalog revision is old or offset exceeds total | Store browse | `VALIDATION_ERROR`; store unchanged |
| Browse/detail echo, ownership, pagination, or visibility mismatch | Browser controller | `IPC_ERROR` for the current request |
| Malformed or request-mismatched mutation result | Mutation controller | `IPC_ERROR`; no current UI projection |
| Invalid/daily/duplicate create draft | Domain input factory | `VALIDATION_ERROR`; no transaction |
| Duplicate/self/missing/invisible authored relation | Domain/store | `VALIDATION_ERROR`; no partial relation or lock leak |
| Stale catalog or entry revision | Store begin/complete | `VALIDATION_ERROR`; canonical state unchanged |
| Same membership/target already locked | Store begin | `VALIDATION_ERROR`; first operation remains authoritative |
| Entry not visible in requested workspace | Store read/mutation | `NOT_FOUND`; no state change |
| Accept target already reviewed | Store begin | `VALIDATION_ERROR`; no mutation retry |
| Delete confirmation is cancelled | Hook/ConfirmPort | No service call and no pending mutation |
| Recoverable accept/delete runtime failure | Hook | Roll back store, retain exact descriptor, expose retry |
| Create/update failure | View/hook | Preserve authored dialog values; no detached replay |
| Mutation commits but reconciliation fails | Hook | Keep mutation success; expose read retry only |
| Older browse/read/mutation succeeds or fails | Controller/hook epoch | Ignore UI projection |
| Workspace/either service changes | Hook effect | Clear all old projection/pending/retry and reset editor before replacement load |

Error UI may render the typed error string, but retry and retained-data behavior
comes from typed state and error code, never parsed message text.

## 5. Good / Base / Bad Cases

- Good: intersecting `project + reference + 检索边界` returns the active-project
  reference with a bounded alias match while excluding another workspace.
- Good: a newer search arrives while Load More is pending. The append completion is
  ignored and the new first page becomes current.
- Good: create a project reference at current catalog revision. It appears through
  the read port as reviewed revision 1, and every older browse cursor is stale.
- Good: an injected accept network failure rolls back, retains the exact target
  revision, and explicit retry accepts that same unreviewed entry once.
- Good: delete converts visible and hidden inbound relations to missing traces in
  one commit without disclosing hidden source IDs.
- Base: an empty fixture returns `{ items: [], total: 0, nextCursor: null }`; a
  missing relation renders its trace without calling `read`.
- Bad: global Memory authors a relation to project-only Memory. Store visibility
  validation rejects it before locking membership.
- Bad: spread `MemoryDetail` into an editable draft. Identity, revision,
  availability, and target metadata survive at runtime despite the narrower type.
- Bad: replay delete after it committed because subsequent browse failed. Retry the
  browse; replaying the mutation would target stale membership.
- Bad: reset only `ScenarioRuntime` and expect mounted Memory state to clear.
  Replace the injected read and mutation service composition.

## 6. Tests Required

- Domain: normalization; labels; match excerpts; review/entry/catalog revisions;
  writable type; evidence/alias/relation validation; explicit authored-field
  clones; catalog-bound cursor; malformed result validation.
- Fixtures/store: every type/scope/confidence/review state; workspace projection;
  search/filter/pagination; missing/available relations; create/update/delete/
  accept; stale revisions; duplicate locks; hidden inbound repair; rollback;
  detached values; reset invalidation; whole-state validation.
- Services: shared-store read-after-write; cloned inputs/results; deterministic
  events/errors/delays; failure rollback; delayed reset rejection.
- Controllers: active-workspace guard; result correspondence; newest request wins;
  stale success/failure suppression; cancellation and service replacement.
- Hook: Y01 browse/read regressions; canonical mutation reconciliation; create/
  update resubmission; exact accept/delete retry classification and invalidation;
  confirmation cancel; mutation lock; retained read data; workspace/service/
  navigation/unmount races.
- Component: loading/empty/error states; review/action legality; create/edit/
  conflict fields; immutable edit identity; failed draft retention; missing
  relations; dialog labelling/focus/Escape/Tab loop; row keyboard navigation;
  bounded overflow classes.
- AppShell: expanded/collapsed navigation; mounted draft restoration; workspace and
  both-service replacement; shared-store mutation projection; accept retry; delete
  cancellation/removal; no unrelated domain calls.
- Final gates: hardcoding, app/node TypeScript, full Vitest, production build, task
  validation, diff check, Tauri debug no-bundle, and fresh Chrome at 1440x900 plus
  1024x768 with geometry/console evidence.

## 7. Wrong vs Correct

### Wrong

```typescript
// Structural typing does not strip canonical fields at runtime.
function cloneDraft(detail: MemoryDetail): MemoryEditableDraft {
  return {
    ...detail,
    aliases: [...detail.aliases],
    relations: detail.relations.map((relation) => ({ ...relation })),
  };
}
```

This leaks immutable identity/revision and canonical relation availability/target
metadata into authored update input.

### Correct

```typescript
function cloneMemoryEditableDraft(draft: MemoryEditableDraft): MemoryEditableDraft {
  return {
    description: draft.description,
    body: draft.body,
    confidence: draft.confidence,
    sourceQuote: draft.sourceQuote,
    reasoning: draft.reasoning,
    aliases: [...draft.aliases],
    relations: draft.relations.map(({ kind, targetSlug }) => ({ kind, targetSlug })),
  };
}
```

The explicit projection makes runtime shape match the authored contract. The
mutation controller then validates request/result correspondence, and React
reconciles committed state through the independent read port.
