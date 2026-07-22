# Mock Memory list filter read and search

## Goal

Provide a complete, deterministic, read-only Memory browser so users can inspect
the global facts and current-workspace project facts available to the product,
find relevant entries quickly, and understand their evidence and relationships
without implying that a real Memory backend or mutation workflow exists.

## Background

- The approved 43-task roadmap defines Y01 as Memory list, filter, read, and
  search. Y02 separately owns write, update, delete, accept, and conflict
  actions; Y03 owns Organizer configuration, history, apply, quota, and clear.
- The future Memory backend describes global/project scopes; user, feedback,
  project, reference, and daily types; confidence and evidence; aliases; and
  supersedes/conflict relationships. Y01 needs a replaceable frontend contract
  for those visible concepts, not a copy of a storage schema.
- Memory content remains distinct from Chat history, context-budget summaries,
  and Pipeline Ledger stage records. Y01 must not merge those domains.

## Requirements

### R1. Read-Only Memory Contract

- Define typed list/search page, summary, detail, filter, match, evidence, and
  relationship contracts using frontend camelCase domain values.
- A visible entry includes stable identity and slug, scope, type, description,
  confidence, timestamps, optional source quote/reasoning/aliases, body, and
  explicit supersedes/conflict references where present.
- Missing optional evidence or a missing relationship target is a valid visible
  state, not a parsing failure.

### R2. Workspace Scope

- The browser combines global entries with project entries belonging to the
  currently selected workspace.
- Project entries from another workspace must never be returned or retained.
- Switching workspace clears the previous list/detail immediately, reloads the
  new projection, and prevents late success or failure from restoring old data.

### R3. List and Filtering

- Show a deterministic, bounded, paginated list with total count and stable
  ordering.
- Users can filter by all/global/project scope and all/specific Memory type.
- Scope and type filters intersect. Clear restores the unfiltered workspace
  projection.
- Distinguish a genuinely empty Memory store from a valid filter with no
  matching results.

### R4. Search

- A submitted trimmed query searches visible slug, description, body, aliases,
  and source quote with deterministic case-insensitive Mock semantics.
- Results expose a bounded match excerpt and match source without rendering
  unsafe markup or claiming production FTS/BM25 behavior.
- Search intersects with active filters, preserves a committed query for retry,
  and supports an explicit clear action.

### R5. Detail and Relationship Tracing

- Selecting a result loads a separate read-only detail projection.
- Detail renders the full body, metadata, available evidence, aliases, and
  supersedes/conflict relationships without treating conflicts as duplicates.
- Available related entries can be opened directly. Missing targets remain
  visible as unavailable references.

### R6. Async and Error States

- List and detail reads have independent initial loading, refresh/loading,
  failure, retry, and stale-result handling.
- A list refresh failure retains valid prior results with an inline retry;
  initial failure has a focused retry state. Detail failure does not discard the
  list and can be retried independently.
- Pending actions disable only the conflicting control. A late success or
  failure after query/filter/workspace/service replacement cannot mutate the
  current projection.

### R7. Session and Reset Behavior

- Memory state is mounted at AppShell scope, survives temporary navigation, and
  remains isolated from unrelated Chat, Files, Pipeline, Skills, and MCP state.
- Replacing the service or resetting the deterministic scenario clears all old
  Memory projections, pending flags, retry metadata, selection, and errors and
  restores fixed fixtures.

### R8. Product Surface

- Memory is a first-class Sidebar destination with a quiet, work-focused,
  bounded master/detail layout.
- Search, filters, result selection, relation navigation, retry, refresh, and
  clear controls have accessible names, visible focus, and status feedback.
- Long slugs, descriptions, evidence, aliases, and bodies wrap or scroll inside
  their panes. The shell must not gain root horizontal overflow or incoherent
  Header/Sidebar/content overlap at 1440x900 or 1024x768.

### R9. Mock-Only and Replaceable Boundary

- Fixtures and scenario state live outside React components and controllers.
- UI and hooks depend only on the typed service/controller boundary; they do not
  import Tauri APIs, IPC/database DTOs, filesystem APIs, or fixture arrays.
- All IDs, timestamps, delays, errors, pagination, and reset behavior are
  deterministic. No production dependency is added.

### R10. Verification

- Cover domain validation/projection, fixture/store/service behavior,
  controller races, hook state, component interaction, AppShell composition,
  workspace isolation, service replacement, and unrelated-domain isolation.
- Pass hardcoding, TypeScript, full test, production build, task validation,
  diff, Mock-backed Tauri desktop, and fresh-browser gates.

## Acceptance Criteria

- [x] AC1: The default workspace lists its global and project Memory fixtures in
  deterministic order, with detached results, total count, and bounded pages.
- [x] AC2: Scope and type filters intersect correctly; clear restores the full
  projection; empty-store and filtered-no-result states are distinct.
- [x] AC3: Search trims and case-folds input, matches every approved field,
  returns typed bounded excerpts, intersects filters, and clears cleanly.
- [x] AC4: Selecting and retrying detail does not disturb the list; full body,
  evidence, aliases, confidence, timestamps, and relationship kinds render.
- [x] AC5: Supersedes/conflict references remain distinct, available targets can
  be opened, and missing targets are shown without failing the detail.
- [x] AC6: Initial/retained list errors and independent detail errors expose the
  correct retry behavior without discarding valid unrelated state.
- [x] AC7: Query/filter/detail races, workspace switches, navigation, unmount,
  and service replacement suppress all stale successes and failures.
- [x] AC8: AppShell navigation preserves same-workspace Memory state, workspace
  switching clears it immediately, and Memory actions do not mutate other
  feature stores.
- [x] AC9: Keyboard/focus/status semantics and local overflow handling pass in
  component tests and fresh Chrome at actual 1440x900 and 1024x768 viewports.
- [x] AC10: Hardcoding, focused/full tests, TypeScript/build, task validation,
  diff check, and Mock-backed Tauri debug no-bundle all pass.

## Out of Scope

- Memory write, update, delete, accept, conflict resolution, optimistic mutation,
  trash/recovery, or backend quota enforcement (Y02/Y03).
- Organizer configuration, scan/cluster/plan/apply history, manual runs, quota
  management, retention, reconcile, archive, or clear (Y03).
- Real extraction, persistence, Markdown files, SQLite/FTS, Rust commands, IPC,
  network, or filesystem behavior.
- Chat history search, context compaction/checkpoints, automatic Memory
  injection, or Pipeline Ledger stage/task records.
- A Tauri Memory adapter or final backend schema freeze.
