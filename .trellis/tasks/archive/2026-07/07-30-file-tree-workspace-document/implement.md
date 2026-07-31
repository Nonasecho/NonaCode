# Implementation Plan: File Tree And Workspace Document (Task 4.1.1)

## Step 0 — RESOLVED (user decision 2026-07-30): gate learns the feature ternary, both branches pinned ("Option A hardened")

Background: `collectCompositionInventory` (`security-capability-gate.mjs:96`) only registered `const x = new Foo(...)` (NewExpression initializers); the feature ternary was skipped → slot absent from inventory → `high-risk-composition-implementation`. Browser/jsdom (all AppShell UI tests, `pnpm dev`) share the single composition root and need Mock in these slots, so the ternary is required. Decision: keep the single composition root and the standard ternary; extend the gate to parse it and pin BOTH branches (net supervision increase — the Mock branch also comes under gate control).

- [ ] Gate parser (`collectCompositionInventory`, `security-capability-gate.mjs:93-98`): when a variable declaration initializer is a `ConditionalExpression` whose `whenTrue` AND `whenFalse` are each a `NewExpression` with identifier callee, record primary = `whenFalse` (real branch) and `mockFallback` = `whenTrue` (mock branch) — positional rule matching the house pattern `isMock(...) ? new Mock…(…) : new Tauri…(…)`. Inventory slot shape: `{ constructor, module, mockFallback?: { constructor, module } }`.
- [ ] Gate check (`evaluateSecurityInventory`, `security-capability-gate.mjs:272-279`): compare primary constructor+module as today; additionally require exact `mockFallback` agreement in both directions (expected-with-fallback vs actual-without, actual-with vs expected-without, or fallback constructor/module mismatch → `high-risk-composition-implementation`).
- [ ] Policy `serviceGates.fileTree.implementations`: `fileTree → { constructor: "TauriFileTreeService", module: "../services/TauriFileTreeService", mockFallback: { constructor: "MockFileTreeService", module: "../services/MockFileTreeService" } }`; analogous `workspaceDocument` entry. Other five gates unchanged (single-ended Mock pins, direct construction).
- [ ] Composition: `const fileTreeService: FileTreeService = isMock(config.features.fileTree) ? new MockFileTreeService(runtime, workspaceFileStore) : new TauriFileTreeService();` — same shape for `workspaceDocumentService` with `config.features.workspaceDocument`.
- [ ] Gate test fixtures (`src/test/security-capability-gate.test.ts`): (a) ternary slot matching both pins → pass; (b) real branch swapped → finding; (c) mock branch swapped → finding; (d) shape mismatch (direct construction where policy pins a `mockFallback`, and ternary where policy is single-ended) → finding.
- Not gate-verified: the ternary *condition* text. Runtime routing is covered by `createAppServices.test.ts` routed/rolledBack pairs and the browser guard `resolveEffectiveDataSource` (browser never instantiates Tauri adapters).
- [ ] Spec updates (Phase 3.3): `.trellis/spec/backend/feature-routing.md:17` — replace the "high-risk slots must keep their direct `const x = new Mock*(...)` form" rule with the two-ended ternary pin; `.trellis/spec/backend/security-capability-gate.md` — document the extended composition inventory.

## 1. Rust store (`services/workspace_files/{mod,store,fs_util}.rs`)

- [ ] `fs_util.rs`: `atomic_write(path, content)`, `no_follow_kind(path)`, `create_new_file(path)`, `create_new_dir(path)` — bind `WorkspacePathScope` prevalidation to the syscall.
- [ ] config v8 migration: `workspace_file_state(workspace_path_key PK, revision INTEGER NOT NULL DEFAULT 1)`.
- [ ] `FileTreeStore` (or `WorkspaceFileStore`): `load`/`refresh` (no-follow walk, build FileTreeNode tree, read revision), `create`/`rename`/`delete` (atomic, bump revision), path-scope binding via `WorkspaceStore::resolve_active_workspace`.
- [ ] `WorkspaceDocumentStore`: `load` (text/markdown/code UTF-8 ≤1MiB; binary→unsupported), `save` (atomic, optimistic concurrency, 1MiB, bump revision).
- [ ] Rust ports of `fileTreeSnapshotValidationError`, `workspaceDocumentValidationError`, `saveWorkspaceDocumentResultValidationError`, `fileTreeNameValidationError`, `classifyWorkspaceDocumentName`.
- [ ] Tests: load shape/ordering/no-follow/sizes; create/rename/delete (conflict/root/invalid-name/not-found); document load (text/binary/>1MiB); save (atomic/stale/1MiB/external-modification/preserves-original); the 4 named denial tests + symlink-escape + permission-error.

## 2. Rust commands + registration

- [ ] `commands/workspace_files.rs`: `file_tree_load/refresh/create/rename/delete`, `workspace_document_load/save`.
- [ ] Register in `generate_handler!`; wire store into `AppState`.

## 3. TypeScript

- [ ] Extend `FileTreeCapabilities`/`WorkspaceDocumentCapabilities` unions; define `fileTreeTauriCapabilities`/`workspaceDocumentTauriCapabilities`.
- [ ] `ipc/fileTree.ts`, `ipc/workspaceDocument.ts`; `mappers/fileTreeMapper.ts`, `mappers/workspaceDocumentMapper.ts` (validators + malformed tests).
- [ ] `TauriFileTreeService`, `TauriWorkspaceDocumentService` (redacted errors — no path).
- [ ] `runtimeConfig.ts` + `createAppServices.ts` (per Step 0 decision) + `security-capability-gate.test.ts` fixture.
- [ ] Transport tests (commands, camelCase, poison, redaction).

## 4. Security policy + roadmap + verification

- [ ] `security-capability-policy.json`: `serviceGates.fileTree.implementations` → real (per Step 0); `compositionImports` += Tauri constructors; `runtimeFeatureKeys` += fileTree/workspaceDocument (if Option A).
- [ ] BACKEND_ROADMAP.md: command count (+7=63), Task 4.1.1 status, service matrix (fileTree/workspaceDocument → IPC complete), next → Task 4.2.1.
- [ ] Gates: `pnpm test --run`, `pnpm check:hardcoding`, `pnpm check:security`, `pnpm build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `verify_contracts`, `verify_backend_roadmap`, `git diff --check`.
