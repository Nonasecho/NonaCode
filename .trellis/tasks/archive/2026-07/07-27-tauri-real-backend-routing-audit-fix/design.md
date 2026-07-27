# Design: Real Tauri Routing And Completed-Backend Audit Fixes

## Boundary

This is a cross-layer corrective task spanning the TypeScript runtime boundary, React composition, Tauri platform adapter, Rust commands/stores, SQLite startup repair, tests, and the owning specs. It does not add a new backend product slice.

```text
Tauri v2 marker
  -> adapters/tauri runtime probe
  -> runtimeConfig effective source
  -> createAppServices
  -> AppShell routes completed features to real services
  -> typed Tauri adapters -> registered Rust commands -> scoped stores -> SQLite
```

## 1. Runtime Availability

- Add a small module under `src/adapters/tauri/` that imports `isTauri` from `@tauri-apps/api/core`; this keeps direct Tauri imports inside the approved platform boundary.
- `runtimeConfig.isTauriAvailable()` delegates to that adapter. No global Tauri API injection is enabled.
- Tests use `vi.stubGlobal('isTauri', true)` and explicitly prove the v2 shape with absent `window.__TAURI__`.
- `resolveEffectiveDataSource` remains the single browser fallback guard. No service constructor gets its own environment probe.

## 2. Composition Coherence

- `App.tsx` passes an explicit `chatRuntimeAvailable` projection to `AppShell`. The projection is true only while Conversation Catalog, Transcript, and History Search all resolve to the shared Mock aggregate. It is false for the current Tauri desktop route because no Task 5.1.1 writer exists.
- `AppShell` clears/skips Mock queue, stream, tool, and context scope work when the projection is false; retry/tool/queue/context actions are not exposed.
- `ChatComposer` receives an availability prop, does not load Mock configuration while unavailable, disables submission, and renders one state message. This is a temporary honesty/safety gate with Task 5.1.1 as the removal owner.
- Provider settings presentation becomes source-neutral. Persisted settings remain isolated from future Mock-only consumers rather than being copied into a second mutable aggregate.

## 3. Workspace, Health, And Platform

- `TauriPlatformPort` uses `@tauri-apps/plugin-dialog.open` and `.confirm`; adapter tests mock the plugin and lock options/results.
- Workspace callbacks include the exact platform port dependency. `SectionTitle` replaces a single ambiguous `busy` prop with add/refresh-specific pending props, preserving fixed icon-button dimensions and `aria-busy`.
- Health effect uses an effect-local current token/cleanup and `safeErrorMessage`; late resolutions and rejections from replaced services are ignored.
- AppShell tests cover add/cancel/add-success, service replacement, and distinct busy icons without depending on real filesystem paths.

## 4. Pipeline Ledger

### Active-workspace guard

Each command acquires `workspace_guard`, resolves the canonical active workspace from `WorkspaceStore`, and performs a store operation that includes the active `cwd_key` in its lookup/update. `query_active_pipelines` keeps its optional wire argument for compatibility but rejects missing/mismatched scope. `query_pipeline_detail` scopes by the active workspace even though the legacy wire contract has only `pipelineId`.

Legacy mutation commands remain registered but start/append/finish/retry operations verify the pipeline or entry belongs to the active workspace before mutation. Scope checks and writes occur in the same chat-history transaction where mutation atomicity matters.

### Atomic create

Add `create_pipeline_with_intake` with the existing create arguments. Its store operation performs, in one transaction:

1. validate and insert the ledger row;
2. transition it to dispatched;
3. append the initial `intake` entry;
4. read the created summary;
5. commit and return the summary.

The Tauri service invokes this command once and maps the returned DTO. Existing low-level commands remain for compatibility and future internal flows. A test trigger/failure fixture aborts the intake insert and proves no ledger row survives.

## 5. Chat-History Repair And Projection

- Add chat-history v14 with a schema-inspecting migration hook. Healthy FTS schemas are a no-op; the exact legacy v13 shape is transactionally materialized into a temporary table, rebuilt with `cwd_key`, and restored with stable `rowid` and content. Column order, indexed/`UNINDEXED` attributes, FTS options, and trigram tokenizer must match the code-owned current or legacy DDL; unexpected/missing schemas fail closed before destructive DDL.
- Extend `WorkspaceStore::reconcile_fact_path_keys` to scan message-FTS `rowid/cwd/cwd_key` and update missing/stale keys in the same repair transaction; Rust remains the owner of cross-platform path normalization.
- Extend upgrade/integration evidence from v11/v12 null-key rows and a legacy-v13 missing-column row through `AppDatabase::open_at` + `WorkspaceStore::initialize` + real History Search.
- `parse_snippet` computes the first marked range from the tagged UTF-8 string, removes tags, and converts prefix/match lengths with `encode_utf16().count()` before serialization. SQL keeps `rank` first and adds code-owned stable tie-break columns.
- Conversation store row mapping stays internal; list and mutation results are projected through a helper that overwrites `workspace_path` with the validated caller display path after `cwd_key` authorization.

## 6. Provider Preview Parity

`mutate_settings` determines whether the returned revision changed from the validated expected revision. It clears process-local previews only for a semantic change. The no-op path leaves both revision and previews intact. Existing apply semantics, lock ordering, atomic transaction, and redaction remain unchanged.

## 7. Compatibility And Documentation

- Existing command names and response casing stay frozen. The new composite command uses explicit response DTO/mapping and is registered in the same change.
- Browser Mock fallback remains available per feature. No existing SQLite migration is removed or rewritten.
- Update feature routing, History Search offset wording, migration/recovery versions, security accepted-risk removal condition, and roadmap command count/status evidence.
- Treat real Tauri smoke as runtime evidence, not a replacement for mapper/transport/store tests.

## Validation And Smoke

Focused tests run after each layer. The final pass runs the complete repository gates. Real desktop smoke launches the current branch, captures the health/version header, verifies the catalog contains real rather than fixture data, opens and cancels the native directory picker, then uses a temporary directory for add/refresh/relaunch/remove persistence where local UI automation is available. The temporary directory must remain on disk after removal.

## Rollout And Rollback

- Rollout is the corrected default Tauri detection; no config opt-in is required.
- Per-feature Mock overrides still provide rollback for completed services.
- The v14 FTS migration preserves indexed rows and is a no-op for healthy schemas; the subsequent reconciliation is idempotent and changes only derived normalized keys.
- The new composite command is additive; reverting the frontend to legacy calls is possible without schema rollback.
- No down migration or live database replacement is claimed. Rollback for v14 is a verified pre-upgrade backup restored to a fresh directory.

## Risks

- A corrected runtime probe exposes real empty/error states previously hidden by fixtures. Empty-catalog and unavailable-writer tests are required.
- Workspace guarding legacy Pipeline commands can reveal callers that relied on cross-workspace IDs; this is intended fail-closed behavior.
- Tauri GUI automation may be unavailable on the host. In that case, retain automated v2 composition evidence and record the exact manual/runtime observation gap rather than claiming smoke passed.
- The worktree has a pre-existing line-ending-only `src-tauri/Cargo.toml` status. Every staging step must use an explicit task-owned file list.
