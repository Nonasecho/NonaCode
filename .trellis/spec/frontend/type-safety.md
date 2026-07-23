# Frontend Type Safety

## Compiler Baseline

- TypeScript strict mode is required.
- JSX uses `react-jsx` and module resolution uses `Bundler`.
- Do not use `unknown as DomainType` to bypass a transport boundary.

## Domain and Transport Contracts

Frontend data crosses four explicit layers:

```text
React/UI -> service contract -> Mock or Tauri service -> transport mapper
```

- `src/domain/**` contains UI-facing camelCase product models only.
- `src/contracts/**` defines service interfaces in terms of domain models.
- `src/adapters/tauri/ipc/**` contains private wire DTOs and command argument shapes.
- `src/adapters/tauri/mappers/**` validates unknown IPC data and maps it into domain models.
- React components and feature hooks must not import from an `/ipc/` path.
- Domain files must not import Tauri APIs, Rust command names, SQLite field names, or wire DTOs.

## Runtime Validation

- `invoke<WireDto>()` is compile-time documentation, not runtime validation.
- Every structured Tauri response must pass through a mapper before leaving the Tauri service.
- Mappers validate object/array shape, primitive types, nullable fields, and stable enums.
- Invalid transport data must throw `AppError` with code `IPC_ERROR`.
- Mappers must construct a fresh domain object; do not return or cast the wire object directly.

## Current Contracts

- Health maps the complete `health_check` snake_case response into `HealthStatus`.
- Workspace keeps its camelCase serde payload separate from the domain model and validates `kind` and `status`.
- Pipeline maps snake_case ledger summaries into a UI domain subset; transport-only `stages_snapshot_json` is validated but not exposed to React.
- Pipeline lifecycle uses camelCase domain-only snapshots, scoped optimistic-revision inputs, and atomic summary/detail/lifecycle results. It has no wire DTO because Mock owns the simulation and Tauri rejects both lifecycle methods before invoke.
- Pipeline command availability and workflow semantics remain owned by A01.
- File tree uses camelCase `FileTreeNode`/`FileTreeSnapshot`/mutation DTOs behind `FileTreeService`. W02 has no wire DTO or Tauri mapper because browser and desktop explicitly compose the Mock-only adapter.
- Workspace documents use separate camelCase `WorkspaceDocument`/load/save DTOs behind `WorkspaceDocumentService`. They remain Mock-only and share `MockWorkspaceFileStore` with the tree service; content and revisions never enter `FileTreeNode`.
- Git inspection uses separate camelCase `ScmWorkspaceSnapshot`, `GitHistorySnapshot`, `GitFileDiff`, and `GitReviewState` DTOs behind `ScmService`/`GitReviewService`. It remains Mock-only, derives only from saved shared-store state, and never adds Git fields to file/document DTOs.
- Provider/Model settings use camelCase `ProviderModelSettingsSnapshot`, discriminated mutation inputs, redacted import previews, and `ProviderModelSettingsService`. A04 is Mock-only and has no wire DTO/mapper; credential values and raw import text are intentionally absent from returned domain types.
- Agent settings use camelCase `AgentSettingsSnapshot`, exhaustive mutation inputs, `DelegationRequestInput`/`DelegationReceipt`, and separate `AgentCatalogService`/`DelegationService` ports. A05 is Mock-only and has no wire DTO/Tauri mapper; `executionOccurred` is the literal `false`.
- Stage workflows use camelCase `StageWorkflowSnapshot`, `StageSkillOption`, stored `skillIds`, an exhaustive mutation union, Stage/Model/Skill triple-revision inputs, and `StageWorkflowService`. A06/K03 is Mock-only, has no wire DTO/Tauri mapper, and remains separate from immutable Pipeline Stage history.
- Execution coordination uses separate camelCase `ExecutionPolicySnapshot`, `MessageBusSnapshot`, and `TodoSnapshot` contracts. A07 is Mock-only, has no wire DTO/Tauri mapper, and validates A05/A06 dependency revisions without owning their catalogs.
- Tool Dock uses camelCase `ToolDockSurfaceCatalog` and `ToolDockSnapshot` contracts, stable `pipelines | tools` identities, exhaustive actions, validated defaults/order/bounds, conservative reconciliation, and detached catalog/snapshot clones. It is Mock-first presentation state with no wire DTO or Tauri mapper.
- Terminal and Background Jobs use camelCase `TerminalWorkspaceSnapshot` / `BackgroundJobWorkspaceSnapshot`, separate service ports, independent optimistic revisions, exhaustive mutation inputs, explicit capability literals, bounded output/log lines, and consistent status/exit metadata. T02 is Mock-only and has no wire DTO, Tauri mapper, or host-process handle.
- Local Tunnel uses camelCase `TunnelWorkspaceSnapshot`, `LocalTunnel`, exhaustive create/stop inputs, explicit capability literals, bounded ports/URLs/failure text, complete status metadata, and one replaceable `TunnelService` port. T03 is Mock-only and has no wire DTO, Tauri mapper, host-process handle, or network boundary.
- MCP Hub uses camelCase category/catalog/browse/install DTOs, exact bounded-complete result metadata, explicit capability literals, optimistic revision input, and one replaceable `McpHubService` port. M01 is application-scoped and Mock-only with no wire DTO, Tauri mapper, Server lifecycle, tool discovery, package, process, filesystem, persistence, or network boundary.
- MCP Server management uses camelCase discriminated transport/configuration DTOs, exhaustive lifecycle/health/capability literals, catalog plus per-Server optimistic revisions, bounded diagnostics and complete tool results, status-only configured values, and one replaceable `McpServerService` port. M02 is application-scoped and Mock-only with no wire DTO, Tauri mapper, host/network execution, persistence, or chat-tool boundary.
- Skill library management uses camelCase Skill/snapshot/preview plus K03 create/validation-report/package-artifact/delete DTOs, exhaustive source/health/policy/action literals including `clawhub`, separate catalog and per-Skill optimistic revisions, typed filters, bounded Markdown/diagnostics/artifact metadata, and one replaceable K01/K03 port. Its internal Mock store exposes typed registry transactions to K02; K03 Stage binding crosses the typed A06 service only. There is no wire DTO, Tauri mapper, host execution, filesystem/network/package archive, or persistence boundary.
- ClawHub uses camelCase catalog/detail/projection/mutation DTOs, semantic versions, exhaustive sort/status/policy/action/outcome/resolution literals, dual catalog revisions, nullable expected installed target pairs, bounded complete results, and one replaceable Mock-only port. K02 has no wire DTO, Tauri mapper, host/network/package/persistence boundary, or duplicate installed catalog.
- Memory uses camelCase browse/read/create/update/delete/accept DTOs plus separate Organizer settings/Model/quota/run/history/decision/apply/clear DTOs. `MemoryBrowserService`, `MemoryMutationService`, and `MemoryOrganizerService` remain independently replaceable Mock ports over the same store. Y01/Y02/Y03 have no wire DTO, Tauri mapper, storage schema, filesystem, database, search engine, LLM, or host-timer boundary.
- Cron uses camelCase `CronTaskSnapshot`, complete discriminated Bash/HTTP/Prompt drafts, catalog plus per-task optimistic revisions, exact capability literals, and one replaceable `CronTaskService`. N02 adds `CronRunSnapshot`, bounded discriminated results/failures/logs, history/task/run correspondence, and a replaceable `CronRunService` over the same Mock store. N01/N02 remain application-scoped and Mock-only with no wire DTO, Tauri mapper, timer, host/network/model execution, persistence, or assistant streaming.
- Application Settings uses camelCase `AppSettingsSnapshot` and `AppUpdateSnapshot`, exhaustive revisioned setting mutations, separate replaceable ports, exact simulated capability literals, and one shared Mock store with independent domain revisions. S01 has no wire DTO, Tauri mapper, OS setting, locale/notification API, network, filesystem, persistence, installer, restart, or background-timer boundary.

## Rules

- Keep domain nullability explicit.
- Use type-only imports when importing interfaces and DTO declarations.
- Keep Mock and Tauri services assignable to the same service contract.
- Validate lifecycle scope, phase/action ordering, revision, active Stage, rejection/apply metadata, entry ownership, and summary/detail agreement before a current result reaches React. Return detached clones from Mock, controller, and fixture helpers.
- Keep `lifecycleMutations: 'simulated' | 'unavailable'` adapter-owned. Do not reintroduce the retired `deferred` literal or cast around the capability union.
- Validate complete file-tree ownership, paths, IDs, sizes, ordering, and next selection in the shared domain/controller boundary before React receives current data.
- Validate complete document identity, presentation/content shape, revision, UTF-8 size, and atomic returned tree metadata before React receives a current load/save result.
- Validate complete repository scope/branch/count/order, commit history, diff line numbers/counts/bounds, and target-scoped review state after stale checks and before React receives current Git data.
- Validate complete Provider/Model identity, ownership, URL/bounds, enabled/default invariants, optimistic revision, capability literals, credential status-only shape, and import preview revision after stale checks and before React receives current data. Return detached clones from fixture, store, controller, and projection helpers.
- Keep `set-credential` out of `RetriableProviderModelMutationInput`. Never cast a secret-bearing mutation into generic retry/event/error state.
- Validate Agent/template/route identities, kinds/origins, bounds, default orchestrator, route references/pairs, dual optimistic revisions, capability literals, Model fallback consistency, and complete receipts before React receives current output. Return detached values from fixtures, stores, services, controllers, and projections.
- Keep authored Agent/template/route content and delegation summaries out of generic retry/runtime event/error state. `RetriableAgentSettingsMutationInput` contains only content-free toggle/remove/default operations.
- Validate Stage workspace identity, Stage identity, stored Skill IDs, projected Model/Skill option uniqueness and bounds, capability literals, Stage/Model/Skill revisions, complete preferred/effective/fallback and global-plus-bound Skill consistency, and every mutation result revision after stale checks. Return detached values from fixtures, stores, services, controllers, and projections.
- Keep authored Stage labels/descriptions out of generic retry/runtime event/error state. `RetriableStageWorkflowMutationInput` contains only content-free remove/toggle/required/reorder operations; restore-defaults has a separate retry variant.
- Validate complete A07 capability literals, scope, identities, order, bounds, optimistic/dependency revisions, legal Policy combinations, immutable Message identities, Todo transitions, and mutation correspondence after stale checks. Return detached values from fixtures, stores, services, controllers, and projections.
- Validate the complete Tool Dock catalog before React receives it. Keep stable surface/action IDs and targets in domain/fixture data, return detached entries from the Mock adapter, and never key Dock behavior by translated titles or cast unsupported future surfaces into the T01 union.
- Tool Dock revision 3 extends the stable union with `terminal | jobs | tunnel` and `terminal | background-jobs | local-tunnel` kinds. All T02/T03 surfaces default closed; do not cast an excluded remote surface into the union.
- Validate complete Terminal/Job scope, capability literals, identities, capacity/bounds, ordered line sequence/timestamps, status/exit consistency, optimistic revision, and mutation correspondence after stale checks. Return detached values from fixtures, stores, services, and controllers.
- Keep authored Terminal input and Job commands out of runtime events, generic errors, notifications, and generic retry state. Runtime events contain operation names only; component-local drafts provide explicit resubmission.
- Tool Dock revision 3 appends the stable `tunnel` ID and `local-tunnel` kind. It defaults closed and must be rendered through the exhaustive ID/icon/kind unions; do not cast excluded remote surfaces into it.
- Validate complete Tunnel workspace scope, capabilities, IDs, port bounds, URL/timestamp/failure invariants, optimistic revision, status transition, and mutation correspondence after stale checks. Return detached values from fixtures, stores, services, controllers, and projections.
- Keep authored Tunnel ports and all Tunnel business values out of runtime events, generic errors, notifications, and generic retry state. Runtime events contain operation names only; the component-local draft provides explicit resubmission.
- Validate complete MCP capability literals, category/entry identity and order, category references, text/tag bounds, installation timestamp/status correspondence, filter/result correspondence, bounded metadata, optimistic revision, and install-result correspondence after stale checks. Return detached values from fixtures, stores, services, controllers, and projections.
- Keep MCP query text and catalog business values out of runtime events and generic notifications. Events contain only `mcpHub.browse` or `mcpHub.install`; installation retry retains only the stable failed entry ID.
- Validate complete MCP Server IDs/order/statuses, discriminated transport fields, configured-value metadata, Hub source installation timestamps, catalog/Server revisions, lifecycle/check/diagnostic invariants, mutation correspondence, and tools ownership/schema after stale checks. Return detached values at every boundary.
- Keep raw environment/header values and all Server business data out of runtime events, generic errors, notifications, snapshots, tools, and generic retry. Events contain only the `mcpServer.*` operation name; create/update drafts are never retriable canonical inputs.
- Treat `tools/list` as Server-owned discovery metadata. Do not cast it to C06 `ChatToolCallSnapshot`, request approval, execute it, append transcript content, or mutate the turn queue.
- Validate complete Skill capability literals, unique identity/name/order, policy/health/timestamp invariants, catalog/per-Skill revisions, preview ownership/metadata, create/validation/artifact/delete correspondence, and import/registry correspondence after stale checks. Registry candidates and `install | update | replace` results must preserve ClawHub source/preview ownership. Validation reports and artifacts must match current Skill/preview revisions; deletion must use a current detached Stage-binding capture. Return detached values at every boundary, and keep selected paths/business content out of results where private, events, generic errors, notifications, and canonical/retry state outside the current hook service.
- Validate complete ClawHub capabilities, catalog/detail ownership, semantic version order, projection status, query/sort/result correspondence, dual revisions, expected installed target pairs, mutation legality, stable update/replacement Skill IDs, and result/preview correspondence after stale checks. Events contain operation names only.
- Keep output paths, Message bodies, and Todo title/description out of runtime events, errors, notifications, and generic retry. Only Policy restore-defaults and Todo status/remove inputs are retriable; authored mutations require explicit component resubmission.
- Validate complete Memory input normalization, workspace visibility, scope/type intersection, match metadata, identity/order, catalog-bound pagination, detail ownership, review/entry revisions, relation counts, static target visibility, and mutation result correspondence after stale checks. Return detached values at fixture/store/service/controller boundaries; runtime events contain only `memory.*` operation names.
- Validate Organizer settings cross-fields and revision, live Provider/Model availability, quota aggregation/ladder, run/report metric consistency, decision gate/apply state, history filter, clear results, and request/result correspondence after stale checks. Exact retry descriptors remain detached and revision-bound; Organizer runtime events contain operation names only.
- Structural assignability is not a runtime projection. Draft clone/project helpers must enumerate authored fields and relation draft fields explicitly; never spread a `MemoryDetail` or canonical `MemoryRelation` into `MemoryEditableDraft`/`MemoryRelationDraft`, because identity, revision, availability, and target metadata would survive at runtime despite the narrower TypeScript return type.
- Validate complete Cron task and run capability literals, unique task IDs/names and run IDs, action branch and bounds, normalized five-field expressions, UTC next-run/status consistency, finite/unlimited/exhausted remaining runs, catalog/task/history revisions, bounded logs/results/failures, retry linkage, handoff eligibility, and mutation correspondence after stale checks. Return detached values at fixture/store/service/controller boundaries; runtime events contain only `cronTask.*` or `cronRun.*` operation names. Keep authored scripts, URLs, headers, bodies, prompts, paths, schedules, names, and conversation content out of generic errors, notifications, events, and retry descriptors.
- Validate complete application setting/update capabilities, theme/effective-theme correspondence, language/general/about bounds, optimistic revisions, current/latest/release version correspondence, canonical timestamps, status/progress/download metadata, and mutation/action result revisions after stale checks. Return detached values at fixture/store/service/controller boundaries; runtime events contain operation names only. Keep release payloads and arbitrary service objects out of generic errors, feedback, and retry descriptors.
- Add mapper tests for valid payloads, null values, missing fields, invalid primitive types, and invalid enums.
- Run `pnpm check:hardcoding`, `pnpm test --run`, and `pnpm build` after changing contracts.

## Anti-Patterns

- Local snake_case DTO declarations in components.
- `invoke<DomainType>()` followed by returning the response unchanged.
- Reusing domain types as wire DTOs because the current field names happen to match.
- Parsing transport-only database JSON inside React components.
- Silently accepting unknown enum values with an unchecked type assertion.
