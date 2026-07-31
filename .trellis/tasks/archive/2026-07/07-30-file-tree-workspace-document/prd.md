# File Tree And Workspace Document Vertical Slice (Task 4.1.1)

## Goal

Make `FileTreeService` (`load`, `refresh`, `create`, `rename`, `delete`) and `WorkspaceDocumentService` (`load`, `save`) usable through the real desktop/Tauri route, backed by the **real filesystem** scoped to the active workspace. This is the first real-filesystem task (§2.4 high-risk slots `fileTree`/`workspaceDocument`); it must establish the path-authorization, atomic-write, and denial-test prerequisites the security gate requires before real constructors are composed.

## Background

- Task 0.4.1 delivered `WorkspacePathScope` (`src-tauri/src/services/security/path_scope.rs`) — canonical prevalidation: absolute-UTF-8, `fs::canonicalize` (follows symlinks → escaping links rejected by containment), `Component::ParentDir` rejection, component-aware `strip_prefix` containment, root-mutation rejection, no-follow `symlink_metadata` for new-child pre-existence, child-name validation. It is **prevalidation only** — the spec (`security-capability-gate.md:62`) mandates binding authorization to the syscall with no-follow / `create_new` / revalidation-after-open / atomic write-temp+rename helpers, which `WorkspacePathScope` does NOT provide and 4.1.1 must add.
- The active workspace root is resolved via `state.workspace_store.resolve_active_workspace(&db).path` (`workspace/store.rs:263-302`) — the canonical root string; `WorkspacePathScope::new(path)` re-canonicalizes (idempotent).
- Mock parity (`MockWorkspaceFileStore.ts`): `FileTreeSnapshot{workspacePath,separator,revision,root}`; mutations `create`/`rename`/`delete` return `{workspacePath, snapshot (deep clone), selectedPath}` and bump `revision`; `save` enforces 1 MiB (`MAX_WORKSPACE_DOCUMENT_BYTES`), optimistic concurrency on `baseRevision` (`revision = baseRevision+1`), atomically updates the file node's `modifiedAt`+`sizeBytes` + `snapshot.revision`, returns `{workspacePath, document, snapshot}`.
- The security gate (`security-capability-gate.mjs:257-281`): `enabled` stays `false` permanently. Enablement = lockstep update of policy `serviceGates.fileTree.implementations` → real constructors + `createAppServices` composition + `compositionImports` allowlist + (feature keys) + the 4 named denial tests (`rejects_outside_workspace`, `rejects_traversal`, `rejects_symlink_escape`, `preserves_original_on_atomic_write_failure`) existing as executable Rust tests.
- No `tauri-plugin-fs` (forbidden; not a direct dep). Real backend uses Rust `std::fs` only: `symlink_metadata` (no-follow) for existence, `create_new` semantics, atomic write-temp+rename for saves.

## Confirmed Boundary

- In-scope contract methods: FileTree `load`, `refresh`, `create`, `rename`, `delete` + `capabilities`; WorkspaceDocument `load`, `save` + `capabilities`.
- **Image rendering deferred**: `tauri-plugin-fs` is forbidden and no asset-protocol exists, so the real backend cannot serve image bytes to the webview. 4.1.1 fully implements **text/markdown/code** documents (UTF-8 read + atomic save). Image and other binary files load as `kind: 'unsupported'` (read-only, `content: null`, no image metadata) — a **documented known difference** from the Mock (which renders fixture images). Full image rendering (src + dimensions) is deferred to a later task that adds an asset protocol + image-header parsing. The roadmap acceptance (path/atomic-save/external-modification/large-file/permission) is fully met by text/markdown/code.
- Capabilities: the domain types `FileTreeCapabilities` (`fileTree.ts:4-8`) and `WorkspaceDocumentCapabilities` (`workspaceDocument.ts:11-15`) are Mock-literal-only (`source: 'mock-scenario'`, `persistence: 'memory'`). 4.1.1 extends the unions to allow real values (skill_library precedent — `SkillLibraryCapabilities.source` is a union) and defines `fileTreeTauriCapabilities` / `workspaceDocumentTauriCapabilities` constants: `source: 'filesystem'`, `persistence: 'filesystem'`, `content: 'deferred'` (FileTree), `save: 'explicit'` (Document, unchanged).
- Feature routing: add `fileTree` + `workspaceDocument` to `RuntimeConfig.features` + `RUNTIME_FEATURE_KEYS` + `createDefaultRuntimeConfig`; Mock fallback retained.
- Reuse: `WorkspacePathScope`, `WorkspaceStore::resolve_active_workspace`, `ServiceError` (`Validation`/`NotFound`/`Conflict`). No new migration (filesystem state, not persisted in SQLite). No new Tauri plugins/permissions.

## Requirements

### R1. FileTree load/refresh — scan the workspace filesystem

- Resolve active workspace root via `workspace_store.resolve_active_workspace(&db).path`; build `WorkspacePathScope::new(root)`.
- Walk the tree **no-follow** (`symlink_metadata`): directories recursed; symlinks treated as leaf nodes (not followed into). A symlink whose target escapes is rejected by `WorkspacePathScope` containment at mutation/read time; in the tree it is a leaf.
- Build `FileTreeNode` tree: `id` (stable hash of canonical path), `workspacePath`, `parentPath`/`path`/`name`, `kind` (directory/file), `modifiedAt` (ISO from `symlink_metadata().modified()`), `sizeBytes` (file size or null for dirs), `children` (directory-first deterministic order; case-insensitive siblings on `\\`).
- `separator`: `\\` on Windows, `/` elsewhere. `revision`: a per-workspace counter persisted in config DB (new table), bumped on mutations; `load`/`refresh` do not bump.
- `refresh` = `load` (re-scan; no cached state in MVP).
- Validate with `fileTreeSnapshotValidationError` (Rust port) before return.

### R2. FileTree create/rename/delete — atomic filesystem mutations

- `create(parentPath, kind, name)`: `WorkspacePathScope::resolve_new_child(parent, name)` → canonical child; if `kind=file`, create with `OpenOptions::create_new(true).write(true)` (no-clobber, no-follow); if `kind=directory`, `fs::create_dir` (errors if exists → `Conflict`). Bump revision. Return fresh snapshot + `selectedPath`.
- `rename(path, name)`: resolve existing (no-follow), validate new name, `fs::rename` (atomic on same filesystem). Bump revision. Return snapshot + new path.
- `delete(path)`: resolve existing, `fs::remove_file` (file) or `fs::remove_dir_all` (dir). Bump revision. Return snapshot + parent path.
- All mutations: validate name (`fileTreeNameValidationError` Rust port), reject root mutation, reject sibling-name conflicts (`Conflict`), classify NotFound/Validation/Conflict via `ServiceError`. No raw path in errors.

### R3. WorkspaceDocument load — read file content (text/markdown/code; binary→unsupported)

- `load(workspacePath, nodeId, path)`: `WorkspacePathScope::resolve_existing(path, File)`. Read `symlink_metadata` for size/modified. Classify by extension (`classifyWorkspaceDocumentName` Rust port): text/markdown/code → read UTF-8 (bounded 1 MiB; reject larger as `UNSUPPORTED_OPERATION`), `content: string`, `encoding: 'utf-8'`, `editable: true`; image/binary → `kind: 'unsupported'`, `content: null`, `image: null`, `editable: false` (image rendering deferred).
- `revision`: the document revision = the per-workspace file-tree revision at last save, or 1 on first load if never saved. Persisted in config DB alongside the tree revision.
- Validate with `workspaceDocumentValidationError` (Rust port).

### R4. WorkspaceDocument save — atomic write with optimistic concurrency

- `save(workspacePath, nodeId, path, baseRevision, content)`: validate `baseRevision` positive + content string; `WorkspacePathScope::resolve_existing(path, File)`. Assert `baseRevision == currentRevision` (else `VALIDATION_ERROR` stale). Bound content ≤ `MAX_WORKSPACE_DOCUMENT_BYTES` (1 MiB, UTF-8 byte count). **Atomic write**: write to a temp file in the same directory (no-follow, `create_new`), `fs::rename` (atomic replace). On failure, temp is removed, original untouched (`preserves_original_on_atomic_write_failure` denial test). Bump document revision + tree revision. Update file node `modifiedAt`+`sizeBytes`. Return `{workspacePath, document, snapshot}`.
- Validate with `saveWorkspaceDocumentResultValidationError` (Rust port): `document.revision == baseRevision+1`, content matches, node metadata atomically updated.

### R5. Path-authorization + denial tests (security gate prerequisites)

- Bind `WorkspacePathScope` prevalidation to the syscall with no-follow `symlink_metadata`/`create_new`/revalidation-after-open/atomic write-temp+rename helpers (added in the new store).
- Write the 4 named denial tests as real Rust tests: `rejects_outside_workspace`, `rejects_traversal`, `rejects_symlink_escape`, `preserves_original_on_atomic_write_failure`. Plus external-modification (mtime changes between load+save), large-file (>1 MiB rejection), and permission-error classification.

### R6. Route, capabilities, mapper, composition, security policy

- Rust commands `file_tree_load`/`refresh`/`create`/`rename`/`delete` + `workspace_document_load`/`save`; register in `generate_handler!`.
- TS IPC DTOs + mappers (`ipc/fileTree.ts`, `ipc/workspaceDocument.ts`, `mappers/fileTreeMapper.ts`, `mappers/workspaceDocumentMapper.ts`) using `expectRecord/expectString/...` + domain validators.
- `TauriFileTreeService` + `TauriWorkspaceDocumentService` with redacted transport errors (no raw path/cause in messages).
- Extend domain capability unions + define Tauri capability constants.
- `createAppServices`: route `fileTree`/`workspaceDocument` via `isMock(config.features.*)` with Mock fallback.
- Security gate script: extend `collectCompositionInventory` to recognize the feature ternary (ConditionalExpression with two NewExpression branches) and register both branches; the gate check compares both ends (user decision 2026-07-30, "Option A hardened"). Update gate test fixtures accordingly.
- Security policy: add `fileTree`/`workspaceDocument` to `runtimeFeatureKeys`; add `TauriFileTreeService`/`TauriWorkspaceDocumentService` to `compositionImports`; update `serviceGates.fileTree.implementations` to two-ended pins — real constructors + `mockFallback` Mock constructors (keep `enabled: false`).

### R7. Documentation + verification

- Update BACKEND_ROADMAP.md: command count (+7), Task 4.1.1 status, service matrix (`fileTree`/`workspaceDocument` → IPC complete), next pointer (→ Task 4.2.1).
- Gates: `pnpm test --run`, `pnpm check:hardcoding`, `pnpm check:security`, `pnpm build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `verify_contracts`, `verify_backend_roadmap`, `git diff --check`.

## Acceptance Criteria

- [ ] `load`/`refresh` build a valid `FileTreeSnapshot` from the real workspace filesystem (no-follow, directory-first order, correct sizes/mtimes).
- [ ] `create`/`rename`/`delete` perform atomic filesystem mutations, bump revision, return fresh snapshot + selectedPath; reject root mutation, sibling conflicts, invalid names, missing targets.
- [ ] `load` reads text/markdown/code as UTF-8 (≤1 MiB); image/binary load as `unsupported` (read-only).
- [ ] `save` writes atomically (write-temp+rename), enforces optimistic concurrency + 1 MiB bound, bumps revision, atomically updates node metadata.
- [ ] The 4 named denial tests (+ external-modification, large-file, permission-error) exist as real Rust tests and pass.
- [ ] No raw path/cause in errors; `ServiceError` Validation/NotFound/Conflict classification.
- [ ] Capabilities report real persistence (`filesystem`); domain unions extended; Mock unchanged.
- [ ] Security policy updated (two-ended `implementations` real+mockFallback + feature keys + imports); gate parses the feature ternary and pins both branches; `pnpm check:security` passes; gate still `enabled: false`.
- [ ] BACKEND_ROADMAP.md records Task 4.1.1 complete only after all gates green.

## Out of Scope

- Image rendering (src + dimensions) — deferred (no asset protocol / fs plugin). Real backend loads images as `unsupported`.
- File watching / live refresh events (polling `refresh` only).
- Large-file streaming (1 MiB bound; >1 MiB rejected as unsupported).
- SCM/Git (Tasks 4.2.1/4.3.1).
- Network/remote files.

## Known Differences (Mock vs Tauri)

- Images: Mock renders fixture images; Tauri loads as `unsupported` (read-only). Documented for the parity gate (Task 10.4.1).
- Persistence: Mock is in-memory (session-only); Tauri is real filesystem.
