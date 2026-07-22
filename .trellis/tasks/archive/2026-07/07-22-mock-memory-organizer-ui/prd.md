# Mock Memory Organizer settings history apply quota and clear

## Goal

Complete the Mock-first Memory product surface with an independently typed
Organizer that lets users configure deterministic organization, inspect quota,
run and review scan-to-plan results, selectively apply safe decisions, inspect
and clear run history, and explicitly clear canonical Memory. The feature must
extend the shared Y01/Y02 store without implying that a real organizer, LLM,
scheduler, filesystem, database, or Tauri adapter exists.

## Background And Confirmed Facts

- The approved roadmap assigns browse/read to Y01, ordinary mutations to Y02,
  and Organizer settings/history/manual run/apply/quota/clear to Y03.
- The public capability inventory treats `MemoryOrganizerApi` as a separate
  boundary from the Y01/Y02 `MemoryApi`.
- The established organizer lifecycle is scan -> cluster -> plan -> gate ->
  apply. Plan actions are keep, merge, delete, mark for review, and rewrite
  guidance; manual runs stage decisions for review rather than silently applying
  them.
- Ordinary global/project Memory has a per-scope limit of 500. Daily entries do
  not consume that quota. Headroom levels are normal above 100, notice at 100 or
  below, degraded at 50 or below, critical at 20 or below, and exhausted at 5
  or below.
- The current Rust surface exposes Memory limits and health only. No organizer,
  quota, history, apply, or clear command exists, so Y03 remains Mock-only.
- Y02 already supplies the canonical entry catalog, revisions, mutation locks,
  reset invalidation, confirmation port, and browse/mutation compatibility that
  Y03 must preserve.

## Requirements

### R1. Dedicated Organizer Boundary

- Add a dedicated typed `MemoryOrganizerService`; do not add organizer methods
  to `MemoryBrowserService` or `MemoryMutationService`.
- Browser, mutation, and organizer services share one canonical Mock Memory
  store in application composition.
- Every service input and output is validated and cloned at its boundary. React
  components depend only on typed state/actions and never import Tauri or store
  implementation details.

### R2. Revisioned Organizer Settings

- Organizer settings include enabled state, an optional configured Model,
  frequency (`none`, `daily`, or `weekly`), local run time, weekly day, target
  scope (`all`, `global`, `projects`, or `current-project`), and mode
  (`conservative`, `standard`, or `aggressive`).
- Settings are application-scoped Mock session state with a revision. Updates
  require the current revision, validate Model availability and schedule fields,
  and commit atomically.
- Enabled scheduled settings expose a deterministic next-run timestamp. Y03 does
  not create a host timer or claim background execution; seeded scheduled run
  history demonstrates the visible scheduled outcome.

### R3. Dynamic Quota Summary

- Quota is derived from current canonical store membership, not a component
  fixture. It reports used, limit, headroom, unreviewed count, archived count,
  and oldest unreviewed age for global and project scopes.
- Daily entries are excluded from ordinary quota. Create/clear/apply projections
  refresh quota immediately through the shared store.
- The tightest scope determines the quota level and visible warning. Quota
  summaries may identify locally owned project scopes but must not mutate or
  change Y01 browse visibility.

### R4. Deterministic Runs And History

- Run Now requires a configured available Model and a legal active workspace
  when the selected scope needs one. Only one organizer run may be active.
- A manual run deterministically snapshots quota and catalog/entry revisions,
  records scan/cluster/plan/gate/apply phases, and produces a completed history
  report without changing canonical Memory.
- Run records expose trigger, status, phase, scope, mode, Model, timestamps,
  input/final/cluster counts, compression ratio, deterministic token usage,
  quota headroom at start, action counts, review notes, rejection buckets, and
  typed decisions.
- History supports status filtering, selection, refresh, retained-data errors,
  empty/loading states, and confirmed clearing of completed history. Active runs
  are retained by history clearing.

### R5. Gate, Review, And Explicit Apply

- Decisions preserve the organizer actions `keep`, `merge-into`, `delete`,
  `mark-review`, and `rewrite-hint`, with risk, reason, affected slugs, expected
  revisions, apply eligibility, and acknowledgement requirements.
- Manual reports never auto-apply. Applyable decisions can be selected; at least
  one must be selected. Destructive selections require confirmation.
- Gate policy defaults low-risk eligible decisions to selected while keeping
  protected/high-risk/review-required decisions unselected or non-applyable.
- Apply validates the run revision, catalog revision, every affected entry
  revision, scope visibility, and decision correspondence. It commits the whole
  selected batch or none, orders merge writes before source deletion, updates
  the run report once, and cannot apply a decision twice.
- Recoverable apply failures retain the exact selected decision IDs for explicit
  retry only while their snapshot still corresponds. Validation, stale, missing,
  cancelled, and already-applied failures are terminal.

### R6. Confirmed Canonical Clear

- Clear Memory requires explicit confirmation plus current catalog revision and
  removes all global, project, and daily entries in one canonical operation.
- Clear increments membership state once, invalidates browse cursors and pending
  organizer plans, refreshes browse/detail/quota, and leaves organizer settings
  and run history intact as an audit trail.
- There is no trash, restore, filesystem deletion, archive browser, or recovery
  promise in Y03.

### R7. Concurrency, Reset, And Interaction Resilience

- Settings updates, Run Now, apply, history clear, ordinary Y02 mutations, and
  canonical clear use explicit locks/revisions so conflicting intents cannot
  commit concurrently or partially.
- Reset restores deterministic Memory and Organizer fixtures and invalidates all
  delayed completions. Workspace/service replacement, cancellation, or unmount
  suppresses stale UI projection without pretending to revoke an accepted store
  mutation.
- Authored settings and selected decisions survive recoverable failures. Pending,
  error, retry, success, and stale-result states are deterministic and scoped to
  the operation that owns them.

### R8. Product Surface And Compatibility

- Memory exposes clear Browse and Organizer modes while keeping both state trees
  mounted so search, filters, selection, drafts, Organizer filters, and selected
  run survive temporary navigation.
- The Organizer surface provides scannable settings, quota, run history, report,
  decision review/apply, history clear, and Memory clear controls at desktop and
  narrow desktop widths with labelled keyboard-accessible controls.
- Y01/Y02 browse, read, create, update, delete, accept, conflicts, retries,
  navigation, and reset behavior remain compatible.

## Acceptance Criteria

- [x] AC1: The separate Organizer contract validates and clones settings, quota,
  run/history, decision, apply, history-clear, and Memory-clear boundaries while
  all three Memory services share one canonical store. Covers R1.
- [x] AC2: Settings persist every required field, reject stale/invalid/model-
  unavailable updates atomically, compute deterministic next-run state, and
  survive navigation. Covers R2 and R7.
- [x] AC3: Quota dynamically reflects global/project membership, excludes daily,
  reports the 500-entry limit and exact ladder boundary states, and refreshes
  after create/apply/clear without changing browse visibility. Covers R3.
- [x] AC4: Run Now records a complete deterministic manual scan-to-gate report,
  rejects duplicate active runs and illegal scope/model inputs, makes no canonical
  mutation, and handles delayed reset/service/workspace replacement safely.
  Covers R4 and R7.
- [x] AC5: History filtering/selection/refresh/empty/error/retained states work;
  confirmed history clear removes only completed records and retains active runs.
  Covers R4 and R7.
- [x] AC6: Decision review represents every action/risk/acknowledgement state;
  explicit apply commits a selected eligible batch atomically with merge-before-
  delete ordering, exact retry, stale protection, and no double apply. Covers R5.
- [x] AC7: Cancelled Memory clear changes nothing; confirmed clear removes all
  canonical entries once, increments catalog state once, invalidates plans, and
  refreshes browse/detail/quota while retaining settings/history. Covers R6-R7.
- [x] AC8: Existing Y01/Y02 focused and AppShell regressions pass against the
  shared Organizer-enabled store, including workspace/service reset and retained
  Browse/Organizer state. Covers R1 and R8.
- [x] AC9: Focused tests, AppShell integration, hardcoding guard, both TypeScript
  projects, full tests, production build, Tauri debug no-bundle, task validation,
  and final diff hygiene pass. Covers all requirements.
- [x] AC10: Fresh-Chrome verification at 1440x900 and 1024x768 exercises Browse/
  Organizer switching, settings, quota, Run Now, history filtering, decision
  selection/apply, history clear, confirmed Memory clear, navigation retention,
  keyboard/focus behavior, and responsive geometry with no application errors,
  overlap, clipping, or root horizontal overflow. Covers R2-R8.

## Out Of Scope

- Real LLM clustering/planning, host timers, scheduled background execution,
  automatic extraction, Chat prompt injection, Chat compaction, Pipeline/Stage
  orchestration, or conflict winner selection.
- Rust/Tauri commands, IPC DTOs, filesystem/Markdown/SQLite storage, persistence,
  migrations, FTS/reconcile, real archive files, trash, restore, or recovery.
- Daily append authoring, retention execution, automatic semantic merging outside
  explicit reviewed apply, and real quota enforcement beyond the canonical Mock
  store's existing entry cap.
- Copying external source code, component structure, styling, assets, test
  structure, or product wording.

## Planning Status

- Repository and public-document evidence resolve the product semantics and
  technical boundaries; no blocking product-intent question remains.
- Goal-mode authorization permits activation after planning validation without
  an additional confirmation pause.
