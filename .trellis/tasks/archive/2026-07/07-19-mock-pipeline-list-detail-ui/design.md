# Design: Mock Pipeline List, Detail, and Stage Timeline

## Boundaries

```text
fixture-owned workspace Pipeline stores / Tauri ledger DTOs
  -> MockPipelineService / TauriPipelineService
  -> PipelineService + typed capability descriptor
  -> PipelineController list epoch + detail epoch
  -> AppShell workspace/selection orchestration
  -> PipelineSidebar master list + PipelineDetailPanel timeline
```

- `src/domain/pipeline.ts` owns summary, detail, ledger entry, source capability, and presentation-safe stable enums.
- `src/contracts/PipelineService.ts` remains the single UI-facing service boundary. Both adapters expose the same read/create methods plus immutable capability metadata.
- `src/mocks/fixtures/pipelineFixture.ts` owns all seeded Pipeline summaries/details and Stage presentation data needed by deterministic scenarios.
- `MockPipelineService` owns workspace-scoped in-memory summaries/details and reset. `TauriPipelineService` remains a ledger adapter and advertises ledger-only capability.
- `PipelineController` owns active-workspace consistency plus separate list and detail epochs. It validates detail ownership before returning it.
- React owns only the selected Pipeline ID and current detached detail projection. It does not derive execution truth from entry counts, missing fields, or database status.

## Domain and Capability Contract

The existing summary/detail DTOs remain the data contract. A static descriptor is added at the service boundary:

```text
PipelineCapabilities {
  source: mock | tauri-ledger
  execution: simulated | unavailable
  detail: full | ledger
  lifecycleMutations: deferred
}
```

The exact field names may be refined during implementation, but the invariant is fixed: capability is typed and adapter-owned. Mock means deterministic simulation; Tauri means durable ledger visibility only. Neither value authorizes A03 mutations.

`PipelineController.loadDetail(pipelineId)` validates:

- an active workspace exists;
- the selected ID is the request target for the current detail epoch;
- `detail.pipeline.pipelineId` equals the requested ID;
- every entry has the same `pipelineId`;
- entry IDs are unique and remain in service order.

Validation failures use `AppError('VALIDATION_ERROR', ...)`. Transport-shape failures remain A01 mapper-owned `IPC_ERROR` values.

## Mock Store

The Mock adapter starts from a typed fixture catalog keyed by workspace path:

```text
workspace path
  -> ordered summaries
  -> detail by pipelineId
```

The default `/mock/workspace` fixture contains multiple simultaneous Pipelines with different last stages and ordered histories. At least one history has nullable provider/model data and at least one has a long summary. Other workspace fixtures may be empty or contain a single Pipeline to exercise scope switching.

`queryActive` and `queryDetail` clone all nested objects before returning. `create` appends a compatible intake Pipeline plus an empty/intake detail. `reset` reconstructs both maps from fixtures so instances never share mutable arrays or entries. Runtime delay/error/event operations retain the existing `pipeline.queryActive`, `pipeline.queryDetail`, and `pipeline.create` keys.

A02 uses snapshot fixtures rather than UI mutation controls. Explicit review/retry/completion transitions are deferred to A03, which can later extend the same store without replacing the A02 read contract.

## Selection and Race Handling

List and detail requests use independent epochs so refreshing the list does not accidentally validate an obsolete detail request.

```text
workspace switch
  -> invalidate list and detail epochs
  -> clear selected ID/detail/error
  -> load new list

pipeline select
  -> set selected ID
  -> start detail epoch
  -> apply only if workspace + selected ID + epoch still match

list refresh
  -> apply current list
  -> preserve selection if ID remains
  -> otherwise clear selection/detail
  -> optionally refresh preserved selection detail
```

A late success or late failure resolves as stale (`null`) and does not clear the current detail loading/error state. Closing the detail panel hides the projection without discarding the selected ID/detail; selecting another Pipeline replaces both. Workspace changes always discard them.

## UI Composition

The right sidebar remains the Pipeline-owned surface.

- Summary cards become buttons with `aria-pressed`/selected styling and compact status/current-stage metadata.
- The detail panel is rendered in the expanded sidebar and can be closed/reopened. It contains a header, typed capability notice, record metadata, and a vertical Stage timeline.
- Timeline rows render semantic outcome icons/colors and optional provider/model/retry/duration/summary fields from domain data.
- Missing Tauri fields render a neutral “not recorded by ledger” state. The UI never substitutes a default provider/model or claims an active subagent.
- Loading, empty, list error, detail error, retry, refresh, and create remain independently actionable.
- Long cwd/summary/model values use wrapping or local scrolling. The panel must stay within the existing sidebar width and viewport height.

Presentation labels and ordering live in a feature-owned typed catalog/helper, not in fixture arrays or inline JSX maps. This also removes the current component-local Pipeline status/Stage business maps when practical within A02.

## Compatibility and Rollback

- A01 command names, create sequencing, IPC DTOs, mappers, and Rust ledger behavior remain unchanged.
- Existing create inserts a new Pipeline and refreshes the list; A02 adds detail visibility without coupling creation to Chat.
- C01-C07 workspace/chat state remains independent. Pipeline detail requests are invalidated by workspace changes through the existing AppShell catalog application path.
- No global store or server-state dependency is introduced.
- Rollback is the single A02 feature commit; the A01 summary-only sidebar remains a valid fallback.

## Verification Strategy

- Service tests establish fixture/reset/detachment/error/create invariants.
- Controller tests establish scope, ownership, epoch, and stale-result invariants.
- Component tests establish accessible selection and all detail/timeline projections.
- AppShell tests establish list-detail composition and workspace/sidebar behavior.
- Full gates include hardcoding, all Vitest tests, production build, task validation, Mock-backed Tauri desktop smoke, and 1440x900/1024x768 visual inspection.
