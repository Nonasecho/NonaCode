# Pipeline List and Detail Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code renders Pipeline summaries, selects a Pipeline, loads ledger detail, projects a recorded Stage timeline, or changes Mock Pipeline fixtures. A02 owns the inspection surface on top of A01; A03 adds a separate lifecycle control projection without changing list/detail ownership. A06 editable Stage workflow order and Model preferences are separate configuration and must not be inferred from or written into this recorded timeline. See `pipeline-lifecycle-contract.md` for review, reject, retry, completion, and Mock Apply.

## 2. Signatures

The replaceable service exposes immutable capability metadata alongside the A01 operations:

```typescript
interface PipelineService {
  readonly capabilities: PipelineCapabilities;
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  queryDetail(pipelineId: string): Promise<PipelineDetail>;
  queryLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot>;
  mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult>;
  create(input: CreatePipelineInput): Promise<PipelineSummary>;
}

interface PipelineCapabilities {
  source: 'mock-scenario' | 'tauri-ledger';
  execution: 'simulated' | 'unavailable';
  detail: 'full' | 'ledger';
  lifecycleMutations: 'simulated' | 'unavailable';
}
```

The controller owns independent list and detail operations:

```typescript
refresh(cwd: string): Promise<PipelineSummary[] | null>;
loadDetail(pipelineId: string): Promise<PipelineDetail | null>;
loadLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot | null>;
mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult | null>;
clearDetailSelection(): void;
```

`null` means the result became stale and must not update React state.

## 3. Contracts

- Capability metadata is adapter-owned. Mock advertises deterministic execution plus simulated lifecycle mutations; Tauri advertises ledger-only detail, unavailable execution, and unavailable lifecycle mutations.
- Pipeline status and Stage ID are separate domains. A Mock intake entry uses `pipelineStatus: 'running'` plus `stageId: 'intake'`; `intake` is not a Pipeline status.
- Mock business objects live in `src/mocks/fixtures/pipelineFixture.ts`, keyed by workspace path. The default Mock workspace contains multiple simultaneous Pipelines with distinct ordered Stage histories.
- `MockPipelineService` reconstructs its maps from fixtures on reset, returns detached summaries/details, keeps instances isolated, and creates a matching running intake detail for the existing A01 create flow.
- List refresh, detail selection, lifecycle read, and lifecycle mutation use independent request epochs. A workspace change invalidates all four and clears the selected Pipeline. A rapid second selection invalidates prior detail/lifecycle operations without invalidating the current list.
- A returned detail is valid only when its record ID matches the requested ID, every entry belongs to that Pipeline, and entry IDs are unique. React preserves service order; it does not re-sort or assume IDs are globally monotonic because Tauri orders by `started_at ASC, id ASC`.
- Closing the detail panel hides it without discarding the selected ID or cached detail. Sidebar collapse/expand and a list refresh preserve selection while the selected summary remains present. A refresh that removes it clears selection and detail.
- The cached lifecycle follows the same close/collapse behavior. Selection/workspace replacement clears lifecycle loading/error/pending/retry state; a current mutation atomically replaces the selected summary, detail, and lifecycle.
- Components consume typed presentation helpers for Pipeline status, Stage, outcome, source copy, timestamp, and duration. Workflow mappings must not return to component-local maps or comparisons.
- Pipeline timeline order is immutable recorded run history. It never imports A06 Stage workflow configuration, reorders because Settings changed, or projects A06 preferred Models into existing entries.
- The Stage timeline renders recorded provider/model/subagent/retry/timing/summary fields. Null ledger fields use explicit unavailable copy; the UI never invents provider/model or claims real Agent execution.
- The Pipeline surface fills the expanded Tool Dock, whose session width defaults to 420 px and is bounded to 320-560 px plus the current viewport maximum. Long cwd, model, and summary values wrap or scroll locally and must not create root horizontal overflow.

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
| Tauri lifecycle capability is unavailable | Explicit read-only copy and no enabled lifecycle controls |
| Current lifecycle read/mutation fails | Separate lifecycle alert/retry; prior detail remains available |
| Lifecycle result belongs to an older selection/workspace | Controller returns `null`; current projection is unchanged |

## 5. Good / Base / Bad Cases

- Good: three Mock Pipelines render for `/mock/workspace`; selecting the coding Pipeline shows only its intake/design/coding entries, including a rejected design and running retry.
- Good: close detail, collapse/expand the right sidebar, reopen the selected card, and refresh the list; selection and detail remain associated with the same Pipeline.
- Good: complete a Mock lifecycle action and replace the matching card summary, selected detail, and lifecycle together while another Pipeline remains unchanged.
- Base: a Tauri ledger Pipeline has no entries and nullable execution fields; the detail panel explains ledger-only capability and renders the empty timeline state.
- Base: another workspace has one created Pipeline or an empty list; switching clears the previous workspace detail before loading the next list.
- Bad: Pipeline A detail resolves after Pipeline B is selected; A returns stale and cannot replace B.
- Bad: a list refresh removes the selected Pipeline; the card, selected state, and detail close together.
- Bad: a Mock fixture or adapter returns duplicate/cross-Pipeline Stage entries; controller validation rejects it before React rendering.
- Bad: a stale lifecycle completion enters the newly selected Pipeline or clears its pending/error state.

## 6. Tests Required

- Mock service: capability metadata, seeded parallel lists, ordered details, nullable/long fields, detached snapshots, workspace isolation, create/detail compatibility, injected errors, reset, and instance isolation.
- Controller: current detail/lifecycle, ownership/order/result validation, rapid selection, late success/rejection, workspace invalidation, independent list/detail/lifecycle epochs, and create path compatibility.
- Component: accessible cards and selected state, source/lifecycle capability notice, ordered timeline, nullable ledger copy, lifecycle actions/retries, close, loading, empty state, and long-content wrapping.
- AppShell: selection persistence across close/collapse/refresh, workspace clearing, newest detail/lifecycle wins, retries, atomic lifecycle projection, and selected-summary removal.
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
