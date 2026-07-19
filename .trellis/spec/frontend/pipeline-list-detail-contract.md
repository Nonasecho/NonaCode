# Pipeline List and Detail Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code renders Pipeline summaries, selects a Pipeline, loads ledger detail, projects a Stage timeline, or changes Mock Pipeline fixtures. A02 is a read-only inspection surface on top of A01. Review, reject, retry, finish, cancel, apply, worktree, and workflow mutation controls belong to later tasks.

## 2. Signatures

The replaceable service exposes immutable capability metadata alongside the A01 operations:

```typescript
interface PipelineService {
  readonly capabilities: PipelineCapabilities;
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  queryDetail(pipelineId: string): Promise<PipelineDetail>;
  create(input: CreatePipelineInput): Promise<PipelineSummary>;
}

interface PipelineCapabilities {
  source: 'mock-scenario' | 'tauri-ledger';
  execution: 'simulated' | 'unavailable';
  detail: 'full' | 'ledger';
  lifecycleMutations: 'deferred';
}
```

The controller owns independent list and detail operations:

```typescript
refresh(cwd: string): Promise<PipelineSummary[] | null>;
loadDetail(pipelineId: string): Promise<PipelineDetail | null>;
clearDetailSelection(): void;
```

`null` means the result became stale and must not update React state.

## 3. Contracts

- Capability metadata is adapter-owned. Mock advertises deterministic simulation; Tauri advertises ledger-only detail and unavailable execution. Neither source exposes A03 lifecycle mutations.
- Pipeline status and Stage ID are separate domains. A Mock intake entry uses `pipelineStatus: 'running'` plus `stageId: 'intake'`; `intake` is not a Pipeline status.
- Mock business objects live in `src/mocks/fixtures/pipelineFixture.ts`, keyed by workspace path. The default Mock workspace contains multiple simultaneous Pipelines with distinct ordered Stage histories.
- `MockPipelineService` reconstructs its maps from fixtures on reset, returns detached summaries/details, keeps instances isolated, and creates a matching running intake detail for the existing A01 create flow.
- List refresh and detail selection use independent request epochs. A workspace change invalidates both and clears the selected Pipeline. A rapid second selection invalidates the first detail request without invalidating the current list.
- A returned detail is valid only when its record ID matches the requested ID, every entry belongs to that Pipeline, and entry IDs are unique. React preserves service order; it does not re-sort or assume IDs are globally monotonic because Tauri orders by `started_at ASC, id ASC`.
- Closing the detail panel hides it without discarding the selected ID or cached detail. Sidebar collapse/expand and a list refresh preserve selection while the selected summary remains present. A refresh that removes it clears selection and detail.
- Components consume typed presentation helpers for Pipeline status, Stage, outcome, source copy, timestamp, and duration. Workflow mappings must not return to component-local maps or comparisons.
- The Stage timeline renders recorded provider/model/subagent/retry/timing/summary fields. Null ledger fields use explicit unavailable copy; the UI never invents provider/model or claims real Agent execution.
- The expanded right sidebar remains 420 px and locally scrollable. Long cwd, model, and summary values wrap inside the sidebar and must not create root horizontal overflow.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| List response belongs to an older list epoch or workspace | Controller returns `null`; current list/loading/error remains unchanged |
| Detail response or rejection belongs to an older selection, detail epoch, or workspace | Controller returns `null`; current detail/loading/error remains unchanged |
| Detail record ID differs from requested ID | `AppError('VALIDATION_ERROR', ...)` |
| Entry belongs to another Pipeline | `AppError('VALIDATION_ERROR', ...)` |
| Entry IDs are duplicated | `AppError('VALIDATION_ERROR', ...)` |
| Mock Pipeline ID is absent | `AppError('NOT_FOUND', ...)` |
| Current detail request fails | Inline detail alert with explicit retry; list and selection stay available |
| Current list request fails | Visible list error; stale selection/detail is cleared |
| Tauri ledger omits provider/model/summary or has no Stage entries | Neutral “not recorded by ledger” UI; no fabricated defaults |

## 5. Good / Base / Bad Cases

- Good: three Mock Pipelines render for `/mock/workspace`; selecting the coding Pipeline shows only its intake/design/coding entries, including a rejected design and running retry.
- Good: close detail, collapse/expand the right sidebar, reopen the selected card, and refresh the list; selection and detail remain associated with the same Pipeline.
- Base: a Tauri ledger Pipeline has no entries and nullable execution fields; the detail panel explains ledger-only capability and renders the empty timeline state.
- Base: another workspace has one created Pipeline or an empty list; switching clears the previous workspace detail before loading the next list.
- Bad: Pipeline A detail resolves after Pipeline B is selected; A returns stale and cannot replace B.
- Bad: a list refresh removes the selected Pipeline; the card, selected state, and detail close together.
- Bad: a Mock fixture or adapter returns duplicate/cross-Pipeline Stage entries; controller validation rejects it before React rendering.

## 6. Tests Required

- Mock service: capability metadata, seeded parallel lists, ordered details, nullable/long fields, detached snapshots, workspace isolation, create/detail compatibility, injected errors, reset, and instance isolation.
- Controller: current detail, ownership/order validation, rapid selection, late success/rejection, workspace invalidation, independent list/detail epochs, and create path compatibility.
- Component: accessible cards and selected state, capability notice, ordered timeline, nullable ledger copy, retry, close, loading, empty state, and long-content wrapping.
- AppShell: selection persistence across close/collapse/refresh, workspace clearing, newest-selection wins, detail retry, and selected-summary removal.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri desktop smoke, and 1440x900/1024x768 visual checks.

## 7. Wrong vs Correct

Wrong: infer execution from ledger state or keep workflow maps inside JSX.

```typescript
const isAgentRunning = pipeline.pipelineStatus === 'running';
const stageLabel = { intake: '需求整理', coding: '编码实现' }[entry.stageId];
```

Correct: render adapter capability and typed presentation separately from recorded state.

```typescript
const source = pipelineSourcePresentation(capabilities);
const status = pipelineStatusPresentation(pipeline.pipelineStatus);
const stage = pipelineStagePresentation(entry.stageId);
```
