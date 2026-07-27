# Restore real Tauri backend routes and audit fixes

## Goal

Restore the completed Tauri backend slices to the real desktop execution path, remove Mock behavior that can masquerade as persisted behavior, and fix the verified correctness gaps found while auditing every backend task currently marked complete. The desktop app must use the real SQLite-backed Health, Workspace, Conversation Catalog, Transcript, History Search, Provider/Model Settings, and available Pipeline Ledger operations by default, while browser development keeps an explicit Mock fallback.

## Background And Confirmed Facts

- `src/app/runtimeConfig.ts:69-70` detects Tauri only through `window.__TAURI__`.
- `src-tauri/tauri.conf.json:12-25` does not enable `app.withGlobalTauri`; Tauri v2 therefore does not inject `window.__TAURI__` by default. The supported module-API probe is `@tauri-apps/api/core.isTauri()`, backed by `globalThis.isTauri`.
- `src/App.tsx:5-8` always uses the default runtime config. The false probe makes all seven completed feature routes and `platform` fall back to Mock in `src/app/createAppServices.ts:150-205,275-277`.
- `MockPlatformPort.pickDirectory()` returns `null` by default, so `AppShell.tsx:2643-2646` exits the add-workspace action without a dialog or mutation. The observed `Record v1 / Config v1 / Memory v1`, `Mock Project`, `/mock/workspace`, Mock conversations, and Pipeline cards are fixture data, not the real databases.
- Existing runtime/composition tests simulate `window.__TAURI__`, so they prove a global mode that the current Tauri v2 configuration does not expose.
- `BACKEND_ROADMAP.md:24-29,212-260` marks Health, Workspace, Conversation Catalog, Transcript, History Search, Provider/Model Settings, and a partial Pipeline Ledger as implemented. The remaining 32 service slots are intentionally Mock-only.
- Production chat message persistence is explicitly owned by future Task 5.1.1 (`BACKEND_ROADMAP.md:381-388`; `.trellis/spec/backend/chat-history-data.md:3-9`). Pipeline lifecycle completion is explicitly owned by Task 6.4.1 (`BACKEND_ROADMAP.md:453-460`).
- Real desktop smoke found an existing v13 database whose `chatHistoryMessageFts` predated the later in-place edit to migration 004 and therefore lacked `cwd_key`; already-applied migrations do not replay, so a forward v14 schema repair is required before startup reconciliation can run.

## Requirements

### R1. Tauri v2 Runtime Detection And Routing

- Detect Tauri through a platform-boundary adapter that delegates to `@tauri-apps/api/core.isTauri()`; do not enable `withGlobalTauri` merely to preserve the obsolete probe.
- In a Tauri v2 runtime where `globalThis.isTauri === true` and `window.__TAURI__` is absent, default all seven completed feature routes and `platform` to Tauri.
- In a browser, keep requested-Tauri fallback to Mock and never instantiate Tauri adapters.
- Replace all tests that treat fake `window.__TAURI__` as the availability contract with the real v2 marker.

### R2. Workspace, Health, And Desktop Platform Behavior

- The add-workspace button must open the native Tauri directory picker, add the chosen directory through `WorkspaceService`, select it, and preserve the choice in `config.sqlite3` across refresh/restart. Cancellation must remain a no-op.
- Tauri confirmation must use the dialog plugin instead of `window.confirm`.
- Add/remove workspace callbacks must track the platform ports in React dependencies.
- Add and refresh operations must show busy feedback on their own buttons; a row mutation must remain row-scoped.
- Health loads must ignore late results after service replacement/unmount and must not surface raw native error text.

### R3. Honest Composition Across Completed And Future Slices

- Real Conversation Catalog, Transcript, and History Search must never silently share state with the Mock message aggregate.
- Until Task 5.1.1 provides a real writer, selecting any real chat-history route must make chat write/queue/stream/context controls unavailable and show a concise unavailable state; it must not append a Mock message that disappears from SQLite.
- Provider/Model Settings UI text must be accurate for both Mock and persisted Tauri sources. It must not claim all settings are memory-only, label catalog actions as Mock-only, or claim that future Mock-only Composer/Queue consumers already use the persisted catalog.
- This task does not make future Mock-only services real and does not advertise missing capabilities.

### R4. Pipeline Ledger Scope And Atomic Creation

- Every registered Pipeline/Ledger read or mutation command must be bound to the active workspace at the Rust boundary; renderer calls may not read or mutate another workspace by omitting/changing `cwd` or by knowing an ID.
- Add a compatible composite command for create + dispatch/start + initial `intake` entry in one chat-history transaction and return the created summary directly. `TauriPipelineService.create` must use this command instead of three independently committed IPC mutations plus a query.
- Preserve existing command names and handlers for compatibility, but enforce active-workspace scope on them. Legacy `start_pipeline` must be idempotent for `dispatched`/`running` without lowering state and must reject terminal restart.
- Keep lifecycle query/mutation capability unavailable; do not implement Task 6.4.1.

### R5. Chat-History Data Correctness

- Add a forward chat-history v14 migration that accepts only the exact code-owned current/legacy FTS DDL (including column order, index attributes/options, and trigram tokenizer), transactionally rebuilds the legacy shape with `cwd_key`, and preserves existing FTS rows/`rowid`; healthy schemas must remain unchanged and malformed schemas must fail at v13.
- Workspace startup reconciliation must backfill/repair `chatHistoryMessageFts.cwd_key` as well as `chatHistory` and `pipeline_ledger`, including upgraded v11/v12 and legacy-v13 data, so real transcript/catalog/search agree after startup.
- History Search snippets must return UTF-16 code-unit offsets over tag-free text, matching JavaScript `slice`, including CJK and supplementary Unicode.
- Preserve FTS rank as the primary ordering and add stable tie-breakers for deterministic offset pagination.
- Conversation summary `workspacePath` must echo the caller/active display path after `cwd_key` matching, not a stale stored path alias.
- Preserve the documented History Search exact-end cursor rule (`offset >= total` is invalid); it is an explicit existing contract, not an audit fix.

### R6. Provider/Model Settings Parity And Redaction

- A semantic no-op mutation must keep the revision stable and retain applicable import previews, matching the Mock store. A real mutation must still invalidate previews.
- Existing secret, import source, preview, notification, retry, and error redaction guarantees must remain intact.
- Add missing closed-projection transport coverage where an audited completed adapter lacks it.

### R7. Specifications, Policy, And Evidence

- Update feature-routing documentation from six to seven completed keys and describe the Tauri v2 availability marker.
- Update migration/recovery documentation to current chat v14, config v2, and supported chat v11/config v1 facts.
- Remove stale fixed command counts from release-risk removal conditions; packaged smoke must cover the current `generate_handler!` inventory. Update the roadmap count if the composite Pipeline command is added.
- Persist this audit, decisions, validation results, and known deferrals in the current Trellis task.

### R8. Delivery

- Work only on `fix/tauri-runtime-routing-audit`, based on `master`; preserve the pre-existing `src-tauri/Cargo.toml` line-ending-only dirty state and exclude it from the commit.
- Run focused tests during implementation, then the complete frontend, Rust, security, hardcoding, contract, roadmap, Trellis, whitespace, and real Tauri smoke gates.
- Produce one coherent work commit, merge it into local `master`, and do not push. The user has explicitly waived the additional Phase 3.4 `ok/行` prompt for this Goal run.

## Acceptance Criteria

- [x] With `globalThis.isTauri === true` and no `window.__TAURI__`, `createDefaultRuntimeConfig()` selects Tauri and `createAppServices()` constructs all seven Tauri services plus `TauriPlatformPort`.
- [x] With no Tauri v2 marker, the same requested routes fall back to Mock; tests cover both shapes and no test relies on fake `window.__TAURI__`.
- [ ] A real Tauri launch shows the actual current database versions (chat 14, config 2, memory 3 or later), contains no `/mock/workspace`/fixture conversations/Pipeline cards unless those values truly exist in SQLite, and invokes real adapters.
- [ ] Clicking add workspace opens a native directory dialog. Cancelling is inert; choosing a temporary directory adds/selects it and survives refresh/relaunch; removing it does not delete the directory.
- [x] Add and refresh buttons expose distinct pending states, callback dependencies are correct, and a late Health result cannot overwrite the replacement service state.
- [x] Real chat-history routes support catalog/transcript/search reads without allowing Mock-only message writes or simulated streaming/queue/context mutations.
- [x] Pipeline command tests prove active-workspace isolation for list/detail and legacy mutations, idempotent start for dispatched/running pipelines, plus rollback when composite creation fails after the ledger insert.
- [x] A legacy v13 FTS table missing the `cwd_key` column upgrades to v14 without losing rows; malformed v13 FTS shapes fail closed; upgraded/late rows with missing key values become searchable after workspace initialization; snippet tests prove ASCII, CJK, and surrogate-pair offsets; rank ties paginate deterministically.
- [x] Conversation alias-path tests prove every returned summary uses the requested display path while preserving normalized scope isolation.
- [x] Provider no-op mutation retains a preview, changed mutation invalidates it, and user-visible Provider text is source-accurate without weakening redaction.
- [x] `pnpm test --run`, `pnpm build`, `pnpm check:hardcoding`, `pnpm check:security`, Rust fmt/clippy/test, both Trellis verifiers, task validation, and `git diff --check` pass.
- [x] A post-change independent review finds no unresolved blocker; one task-owned commit is merged into local `master`, with no push and no accidental inclusion of the pre-existing Cargo line-ending state.

## Out Of Scope

- Task 5.1.1 message/FTS writer, Provider network execution, chat queue/stream/tool/context runtimes, or synchronizing future Mock consumers to persisted Provider settings.
- Pipeline lifecycle query/mutation or execution engine from Task 6.4.1.
- Converting any of the other roadmap Mock-only slots to Tauri.
- Removing Mock fallback, changing accepted FTS rank-vs-chrono behavior, or changing the exact-end History Search cursor contract.
- CSP/core permission risk removal beyond keeping policy evidence current; final packaged release certification remains Task 10.5.1.
- Down migrations, live database replacement, or destructive user-data cleanup.
