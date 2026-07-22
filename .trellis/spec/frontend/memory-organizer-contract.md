# Memory Organizer Contract

## 1. Scope / Trigger

Read this contract before changing Organizer settings, Model availability, quota,
run/history/report DTOs, deterministic planning, gate/apply transactions, either
clear operation, Organizer controller/hook/view, Memory workspace tabs, shared
Memory composition, or reset behavior.

Y03 is an application-settings and workspace-aware Mock surface. It demonstrates
the Organizer lifecycle `scan -> cluster -> plan -> gate -> apply` over the Y01/Y02
canonical Memory store. It does not imply an LLM call, host timer, scheduled job,
filesystem/Markdown/SQLite storage, persistence, Tauri command, trash, restore, or
recovery path.

The ownership chain is:

```text
MemoryWorkspaceView (mounted Browse | Organizer modes)
  -> useMemoryOrganizerState
    -> MemoryOrganizerController
      -> MemoryOrganizerService -> MockMemoryOrganizerService
        -> shared MockProviderModelStore (available Models)
        -> shared MockMemoryStore (entries + Organizer atomic state)
  -> ConfirmPort (apply/history clear/Memory clear confirmation)
```

`MemoryBrowserService`, `MemoryMutationService`, and `MemoryOrganizerService` stay
independently replaceable. Mock application composition injects one
`MockMemoryStore` into all three.

## 2. Signatures

```typescript
export interface MemoryOrganizerService {
  listModels(): Promise<MemoryOrganizerModelRef[]>;
  readSettings(): Promise<MemoryOrganizerSettings>;
  updateSettings(input: MemoryOrganizerSettingsUpdateInput): Promise<MemoryOrganizerSettings>;
  readQuota(input: MemoryQuotaReadInput): Promise<MemoryQuotaSummary>;
  listHistory(input: MemoryOrganizerHistoryInput): Promise<MemoryOrganizerHistorySnapshot>;
  readRun(input: MemoryOrganizerRunReadInput): Promise<MemoryOrganizerRunDetail>;
  runNow(input: MemoryOrganizerRunInput): Promise<MemoryOrganizerRunDetail>;
  apply(input: MemoryOrganizerApplyInput): Promise<MemoryOrganizerApplyResult>;
  clearHistory(input: MemoryOrganizerHistoryClearInput): Promise<MemoryOrganizerHistoryClearResult>;
  clearMemory(input: MemoryOrganizerClearMemoryInput): Promise<MemoryOrganizerClearMemoryResult>;
}
```

The AppShell-owned hook is:

```typescript
useMemoryOrganizerState(
  service: MemoryOrganizerService,
  workspacePath: string | null,
  active: boolean,
  confirmPort: ConfirmPort,
  onCanonicalMutation: () => void | Promise<void>,
): MemoryOrganizerState
```

Stable Organizer values are:

```typescript
type MemoryOrganizerFrequency = 'none' | 'daily' | 'weekly';
type MemoryOrganizerTargetScope = 'all' | 'global' | 'projects' | 'current-project';
type MemoryOrganizerMode = 'conservative' | 'standard' | 'aggressive';
type MemoryOrganizerRunTrigger = 'manual' | 'scheduled';
type MemoryOrganizerRunStatus = 'running' | 'completed' | 'failed';
type MemoryOrganizerAction = 'keep' | 'merge-into' | 'delete' | 'mark-review' | 'rewrite-hint';
type MemoryOrganizerRisk = 'low' | 'medium' | 'high' | 'protected';
type MemoryOrganizerApplyState = 'pending' | 'applied' | 'invalidated' | 'not-applicable';
type MemoryQuotaLevel = 'normal' | 'notice' | 'degraded' | 'critical' | 'exhausted';
```

## 3. Contracts

### 3.1 Models And Settings

- `listModels()` projects enabled Models from enabled Providers in the current
  `MockProviderModelStore` snapshot. No Organizer fixture, service, or component
  owns a duplicate Model catalog.
- Model references contain only `id`, `providerId`, and `label`. Settings updates
  validate the exact reference against the captured provider revision before and
  after delay.
- Settings carry a positive revision, enabled state, nullable Model, frequency,
  `HH:mm` local time, nullable weekday, target scope, mode, and nullable next-run
  timestamp. Weekly requires weekday 0-6; every other frequency requires `null`.
- `nextRunAt` is deterministic visible state. It does not start a timer. Scheduled
  fixture history is evidence of a modeled outcome, not a live scheduler.
- Settings updates require the current revision, serialize through the settings
  lock, and commit the complete validated draft atomically.

### 3.2 Quota

- The ordinary per-scope limit is `500`. Global entries share one global row;
  project entries count in their owning workspace row. Daily entries do not count.
- Rows expose used, limit, headroom, unreviewed count, archived count, oldest
  unreviewed age, and level. The tightest row determines the aggregate level.
- Exact headroom boundaries are: normal above 100, notice at 100 or below,
  degraded at 50 or below, critical at 20 or below, and exhausted at 5 or below.
- Quota is a projection from current canonical membership. Create, apply, and
  clear become visible on the next read without changing Y01 visibility rules.

### 3.3 Runs And History

- Run Now requires a configured available Model, the current settings revision,
  and a workspace when the selected target scope needs one. Only one run may own
  the Organizer run lock.
- A manual run captures settings, catalog/entry revisions, quota headroom, scope,
  mode, and Model before delay. It deterministically records every lifecycle phase
  and produces a completed report without changing canonical Memory.
- A report contains identity/revision, trigger/status/phase, timestamps, counts,
  compression ratio, token usage, action counts, quota-at-start, review notes,
  rejection buckets, failure text, and typed decisions.
- History is revisioned and filterable by `all | running | completed | failed`.
  Clearing history removes completed/failed records and retains active runs.
- Read failures retain corresponding valid settings/quota/history/report data and
  expose focused retry. Selection remains only while its run is in the filtered
  snapshot.

### 3.4 Gate And Apply

- Every decision carries stable identity, action, risk, reason, affected slugs,
  source/target entry IDs and expected revisions, optional complete merge draft,
  eligibility, default selection, acknowledgement requirements, and apply state.
- Manual reports never auto-apply. Gate policy selects only eligible safe defaults;
  protected/high-risk/review-only decisions stay unselected or non-applicable.
- Apply requires at least one current eligible pending decision. Destructive merge
  or delete selections pass through `ConfirmPort` before the service call.
- Apply validates run revision, catalog revision, selected-decision correspondence,
  acknowledgements, workspace visibility, and every affected entry revision both
  before and inside the transaction.
- The batch commits all or none. Merge target writes occur before source deletes.
  Membership increments the catalog once; surviving changed entries increment once;
  inbound relations to deleted entries become missing traces.
- The same transaction updates the run report. An applied decision cannot apply
  twice. Reset, stale revision, missing entry, or any validation failure commits
  neither Memory nor report state.
- Exact retry is retained only for non-`AppError` exceptions or
  `NETWORK_ERROR | IPC_ERROR | UNKNOWN_ERROR`, and only while captured run,
  decision, catalog, service, and workspace revisions still correspond.

### 3.5 Clear, Reset, And Races

- Clear Memory requires confirmation plus current catalog revision. It removes
  global, project, and daily entries in one membership transaction, increments the
  catalog once, invalidates unapplied decisions, and retains settings/history.
- Clear History and Clear Memory are separate operations. Neither implies trash,
  restore, archive-file deletion, filesystem work, or recovery.
- History clear may overlap settings work or an active run: it removes only
  non-running reports and its history revision rejects a run that starts after
  capture. It must serialize with apply and Memory clear because both mutate the
  same retained run/report graph.
- Settings, run, apply, history clear, Memory clear, and Y02 mutations use explicit
  locks. A conflicting intent fails before partial mutation.
- Reset advances the shared store generation, clears all locks, restores entry and
  Organizer fixtures together, and rejects every old delayed completion even when
  visible revisions repeat.
- Workspace/service replacement and unmount cancel controller epochs and suppress
  stale UI projection. They do not pretend to revoke a canonical mutation already
  accepted by the service.

### 3.6 View And Presentation

- Memory has mounted `Browse | Organizer` modes. Switching mode or temporarily
  leaving Memory preserves each same-workspace state tree; workspace or any Memory
  service identity replacement clears incompatible projection and retry state.
- Organizer presentation catalogs own status/action/risk/apply/quota labels and
  tones, schedule/scope/mode labels, weekday options, and apply-ready status. React
  must not map workflow literals or business option records inline.
- The work surface renders settings, quota, Run Now, filtered history, selected
  report metrics, decisions, apply, history clear, and Memory clear with labelled
  keyboard-accessible controls.
- Desktop may use columns; narrow desktop stacks inside local scrolling. Tabs and
  header remain visible, long IDs/paths/reasons wrap locally, and root horizontal
  overflow is forbidden at 1440x900 and 1024x768.

## 4. Validation & Error Matrix

| Condition | Boundary | Required result |
|---|---|---|
| Malformed Model/settings/quota/run/decision/result | Domain/service/controller | `VALIDATION_ERROR` or `IPC_ERROR`; no current projection |
| Disabled/missing Model or provider snapshot changes during delay | Service | `VALIDATION_ERROR`; settings/run does not commit |
| Stale settings/history/catalog/run/entry revision | Store begin/complete | Reject; canonical state and report unchanged |
| Duplicate active run or conflicting lock | Store begin | Reject; first transaction remains authoritative |
| Scope requires a workspace but none is active | Domain/store | `VALIDATION_ERROR`; no run |
| Manual run completes | Store/service | Report committed; canonical Memory unchanged |
| Empty, unknown, ineligible, already-applied, or unacknowledged selection | Domain/store | Reject whole apply batch |
| Apply fails after locks or delay | Store/service | Roll back entry candidate, report candidate, and every lock |
| Recoverable apply runtime failure | Hook | Keep exact descriptor only while revisions correspond |
| Apply commits but browse reconciliation fails | Hook/AppShell | Keep success; retry reads only, never replay apply |
| History clear confirmation cancelled | Hook/ConfirmPort | No service event or state change |
| Memory clear confirmation cancelled | Hook/ConfirmPort | No service event or state change |
| Confirmed Memory clear | Store | Remove all entries once; retain settings/history; invalidate plans |
| Reset during delayed settings/run/apply/clear | Store generation | Old completion rejects and releases locks |
| Workspace/service/navigation replacement | Controller/hook epoch | Stale callback projects nothing into replacement scope |

## 5. Good / Base / Bad Cases

- Good: update weekly settings at the current revision using a Model projected from
  the live Provider catalog. The next timestamp changes deterministically and the
  authored draft resets only after success.
- Good: run manually, review all five action kinds, confirm two safe defaults, then
  apply. The merge target writes before source deletion, catalog changes once, and
  the report records those exact decisions as applied.
- Good: clear canonical Memory and then read history. Entries and quota become zero,
  pending plans invalidate, while settings and audit reports remain.
- Base: history and canonical Memory are empty. Reads return valid empty snapshots;
  Run Now may create a zero-input completed report without inventing Memory.
- Bad: cache a JSX Model list or Organizer label map. Provider changes and workflow
  additions would make UI behavior stale and violate the hardcoding guard.
- Bad: replay an apply mutation because later browse reconciliation failed. The
  canonical batch may already be committed; retry only the failed read.
- Bad: reset only `ScenarioRuntime`. The shared Memory store and injected service
  identities must reset/replace together for mounted React state to observe it.

## 6. Tests Required

- Domain/presentation: all literals and invalid values; settings cross-fields;
  detached clones; dynamic Model projection; exact quota ladder boundaries;
  decision/report metric correspondence; complete label/tone catalogs.
- Fixtures/store: deterministic settings/history; daily exclusion; every action;
  run no-write behavior; atomic merge-before-delete apply; stale/double apply;
  lock conflicts; hidden inbound repair; both clears; reset during delay.
- Service: live Provider filtering; cloned inputs/results; operation-only events;
  Model revision changes; deterministic delay/errors; rollback and reset rejection.
- Controller: result correspondence, active-workspace guard, newest request wins,
  service/workspace replacement, cancellation, stale success/failure suppression.
- Hook: retained reads; settings draft; selection defaults; confirmation cancel;
  exact retry classification/invalidation; mutation locks; canonical refresh;
  navigation/workspace/service/unmount races.
- Component: every loading/empty/error/pending/success state; labelled settings,
  history and destructive controls; decision eligibility; keyboard mode switching;
  mounted state retention; bounded local overflow.
- AppShell: all three services share one store; run/apply/clear changes reconcile to
  Browse; Y01/Y02 behavior remains; scenario reset replaces Organizer state once.
- Final gates: hardcoding, app/node TypeScript, full Vitest, production build, Tauri
  debug no-bundle, task validation, diff check, and fresh Chrome at 1440x900 plus
  1024x768 with exact viewport, geometry, screenshot, and error evidence.

## 7. Wrong vs Correct

### Wrong

```typescript
const models = [{ id: 'model-a', providerId: 'provider-a', label: 'Model A' }];

if (run.status === 'completed') {
  return <button onClick={apply}>Apply</button>;
}
```

This duplicates Provider truth and maps a workflow literal in React. Provider
changes or a status extension can make the visible control disagree with service
validation.

### Correct

```typescript
const models = projectMemoryOrganizerModelCatalog(providerSnapshot);
const presentation = memoryOrganizerRunStatusPresentation(run.status);

return (
  <>
    <StatusChip tone={presentation.tone}>{presentation.label}</StatusChip>
    {memoryOrganizerRunCanApply(run) ? <ApplyButton state={state} /> : null}
  </>
);
```

The Provider snapshot remains canonical, and the exhaustive domain presentation
catalog owns labels, tones, and apply-ready workflow semantics.
