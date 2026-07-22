# Mock Memory write update delete accept and conflict

## Goal

Extend the Y01 workspace-aware Memory browser with complete, deterministic Mock flows for creating, updating, deleting, accepting, and linking conflicting Memory entries. The result must let frontend users exercise the public Memory mutation surface before any real backend adapter exists, without weakening the typed service boundary established by the browser.

## Background And Confirmed Facts

- The approved roadmap assigns list/filter/read/search to Y01, mutation flows to Y02, and Organizer settings/history/apply/quota/clear to Y03.
- Y01 is merged and supplies the canonical Memory domain, fixtures, store, browse/read service, controller, hook, view, AppShell composition, and focused regression suite.
- The public reference semantics define `accept` as moving an `unreviewed` entry to `reviewed`; it is not conflict resolution.
- Conflict evidence is a typed `conflicts-with` relation. No evidence supports a separate winner-selection or merge command.
- `daily` is a special append-only journal type and is not exposed as an ordinary write type.
- This roadmap phase is frontend Mock-first. Rust commands, Tauri IPC, files, databases, persistence, and real adapters are outside the task.

## Requirements

### R1. Typed Mock Mutation Boundary

- Add a dedicated typed Memory mutation contract for create, update, delete, and accept operations.
- The Mock mutation service and Y01 browser service must share one canonical store so every successful mutation is immediately observable through browse/read.
- Existing browser consumers must remain read-only-compatible; they must not be forced to implement mutation methods.

### R2. Review State And Accept

- Every ordinary Memory entry exposes `reviewed` or `unreviewed` state and an entry revision.
- Entries created through this UI start as `reviewed`.
- `accept` is available only for `unreviewed` entries and atomically changes them to `reviewed` with a new revision.
- Fixtures include at least one `unreviewed` entry so accept can be exercised without inventing an unreviewed-create control.

### R3. Create

- Users can create `user`, `feedback`, `project`, or `reference` Memory in global scope or the active project scope.
- `daily` cannot be selected or submitted through ordinary create.
- Slug, scope, type, description, body, confidence, source quote, reasoning, aliases, and typed relations are validated before canonical state changes.
- A project entry always belongs to the active workspace; a global entry never carries a workspace path.
- Slugs are globally unique across the canonical Mock store because relations resolve by slug. Duplicate slugs, invalid evidence, invalid targets, stale catalog state, and concurrent membership changes fail atomically.

### R4. Update

- Users can edit description, body, confidence, source quote, reasoning, aliases, and relations.
- Identity fields are immutable after creation: slug, scope, workspace, and type cannot be changed.
- Updates require the current entry revision and either commit all authored fields or none.
- A failed update retains the authored draft so the user can correct or resubmit it.

### R5. Delete

- Delete requires explicit confirmation plus current catalog and entry revisions.
- A successful delete removes the target from canonical browse/read results in one atomic operation.
- Available inbound relations to the deleted entry remain visible as `missing` references with the target slug and descriptive trace; they are not silently cascaded away.
- Delete does not expose trash, restore, bulk clear, or Organizer behavior.

### R6. Conflict Relations

- Create and update can add or remove typed `conflicts-with` references to visible Memory entries.
- Conflict references cannot target the entry itself, duplicate the same relation, or cross an invalid workspace visibility boundary.
- Conflict display remains a relationship trace. Y02 does not choose a winner, merge entries, accept a conflict, or imply that `accept` resolves conflicts.
- Existing `supersedes` and missing relations remain valid and are preserved unless the authored update explicitly changes the relation set.

### R7. Atomicity, Concurrency, And Reset

- Membership mutations use an expected catalog revision; target mutations use an expected entry revision.
- Catalog revision belongs to the canonical store's entry membership, not to the active workspace. It changes once for create/delete, is exposed by browse, and invalidates pagination cursors created against older membership.
- The Mock store serializes conflicting membership/target operations, prevents delayed stale commits after reset, and rolls back active operations on failure.
- No mutation is optimistic. The UI changes canonical Memory only after the service succeeds.
- Reset restores the deterministic fixture and invalidates all delayed mutation completions.

### R8. Resilient Interaction States

- Create and edit use labelled, keyboard-accessible forms with visible field validation and deterministic pending/error states.
- Mutation controls disable only work that would conflict with the active operation; unrelated browsing remains usable when safe.
- Workspace changes, service replacement, cancellation, or unmount prevent stale completions from projecting into the current view. Projection cancellation does not revoke a mutation already accepted by the service; service failure/reset still rolls back before commit.
- Content-bearing create/update failures retain drafts but do not expose an automatic replay action. Recoverable runtime failures for content-free accept/delete retain an exact semantic retry descriptor; validation, stale-revision, and not-found failures do not.
- Successful mutation refreshes the canonical list/detail while preserving a sensible selection under current search and filters.

### R9. Product Surface And Compatibility

- The Memory view no longer presents itself as read-only and exposes clear create/edit/delete/accept/conflict controls where legal.
- Review state, evidence, conflicts, pending state, errors, and success feedback are scannable at desktop and narrow desktop widths.
- Existing Y01 search, filters, pagination, relation navigation, retained-data behavior, and empty/error states continue to work.

## Acceptance Criteria

- [x] AC1: Create succeeds for each ordinary type and legal scope, defaults to reviewed, appears through browse/read, and rejects `daily`, duplicate slugs, invalid evidence, invalid relations, and stale catalog state without partial mutation. Covers R1-R3 and R7.
- [x] AC2: Update changes only editable content/evidence/relations, increments the target revision, leaves identity fields fixed, and retains the draft after failure. Covers R4 and R8.
- [x] AC3: Accept appears only for unreviewed entries, changes exactly that entry to reviewed with one revision increment, and supports exact retry after an injected failure. Covers R2, R7, and R8.
- [x] AC4: Delete confirmation can be cancelled; confirmed deletion removes the entry atomically, increments membership state, converts all legal inbound references to missing trace records, and supports exact retry after an injected failure. Covers R5, R7, and R8.
- [x] AC5: Users can add and remove conflicts-with relations without self-links, duplicates, unavailable targets, invalid cross-workspace references, winner selection, or merge semantics. Covers R6.
- [x] AC6: Concurrent duplicate operations and reset during delay cannot commit; stale revisions cannot mutate; workspace/service changes, projection cancellation, and unmount cannot project late results. Covers R7-R8.
- [x] AC7: Y01 browse/read/search/filter/pagination/relation-navigation regressions pass against the shared mutated store and the existing browser contract remains independently usable. Covers R1 and R9.
- [x] AC8: Focused tests, AppShell integration, hardcoding guard, TypeScript checks, full tests, production build, Tauri debug build, task validation, and diff checks pass. Covers all requirements.
- [x] AC9: Fresh-Chrome verification at 1440x900 and 1024x768 exercises create, edit/conflict, accept, delete/cancel, failure/retry, filters, and relation navigation with no overlap, clipping, horizontal overflow, or console errors; component tests assert dialog labelling, focus entry, Escape close, and keyboard activation. Covers R8-R9.

## Out Of Scope

- Memory Organizer configuration, history, manual run, apply/review queues, quota summaries, and clear-all controls (Y03).
- Daily append UI, extraction plans, automatic compaction, chat integration, Pipeline Ledger, or stage orchestration.
- Conflict winner selection, automatic merge, reject, bulk mutation, trash, restore, and recovery.
- Rust, Tauri commands, IPC DTOs, filesystem/database storage, persistence, migrations, and real backend adapters.
- Copying external source code, DTOs, component structure, CSS, or product wording.

## Planning Status

- Repository-answerable questions are resolved by the roadmap, current implementation, mature Mock mutation patterns, and public capability semantics.
- No blocking product-intent questions remain. Goal-mode authorization permits activation after planning review without an additional confirmation pause.
