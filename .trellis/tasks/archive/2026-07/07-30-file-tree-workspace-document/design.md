# Design: File Tree And Workspace Document Vertical Slice (Task 4.1.1)

## Boundaries

- New Rust service `src-tauri/src/services/workspace_files/{mod.rs,store.rs,fs_util.rs}` owns all real-filesystem logic, scoped by `WorkspacePathScope`. `fs_util.rs` holds the operation-bound helpers `WorkspacePathScope` does not: no-follow existence, `create_new` file/dir create, atomic write-temp+rename.
- `store.rs` implements `FileTreeStore` (load/refresh/create/rename/delete) + `WorkspaceDocumentStore` (load/save) — or one `WorkspaceFileStore` with both. Both take `&AppDatabase` (for the per-workspace revision counter) + reach `WorkspaceStore` via the active-root path passed in by the command (the command calls `workspace_store.resolve_active_workspace`).
- Rust commands (`src-tauri/src/commands/workspace_files.rs`): thin wrappers.
- TS IPC + mappers + `TauriFileTreeService`/`TauriWorkspaceDocumentService`.
- Domain capability unions extended; Tauri capability constants added.
- Security policy: `serviceGates.fileTree.implementations` → two-ended pins (real constructor + `mockFallback` Mock constructor, per Step 0 decision); gate parser extended to read the feature ternary; `compositionImports` + `runtimeFeatureKeys` updated; `enabled` stays `false`.
- No migration for the tree state itself; a small config-DB table `workspace_file_state(workspace_path_key PK, revision)` persists the per-workspace tree/document revision. Additive config v8 migration.

## Per-workspace revision

- `workspace_file_state` table: `(workspace_path_key TEXT PK, revision INTEGER NOT NULL DEFAULT 1)`. Created on first `load` (INSERT IF NOT EXISTS). Bumped on every create/rename/delete/save. `load`/`refresh` read (no bump). `readQuota`-style: `db.with_config` read, `db.with_config_mut` bump.
- The document revision = the same per-workspace `revision` (save bumps it; load reads it). The Mock tracks document revision separately per-node, but the domain only requires `save.revision == baseRevision+1` and `load.revision >= 1`. A single per-workspace counter satisfies the contract (every save bumps it; load returns the current counter as the document's revision). First load of a never-saved doc returns `revision = 1` (the seeded counter).

## No-follow tree walk

- `fs::read_dir` + `symlink_metadata` per entry. Symlinks: report as their link kind (`symlink_metadata().is_dir()` reflects the link itself, not the target — on most platforms `symlink_metadata` does NOT follow; `is_dir()` on symlink_metadata is false for symlinks). Treat symlinks as **leaf file nodes** (don't recurse, don't follow) — safest. The `path` is the link's path; `sizeBytes` from `symlink_metadata().len()`.
- Node `id`: `format!("{}", blake3/hash of canonical_path)` — but the tree may contain entries that don't canonicalize cleanly (symlinks). Use a stable hash of the **entry path relative to root** (not canonical) so ids are stable across loads and don't depend on symlink resolution. `id = hex(short_hash(workspace_path_key + relative_path))`, canonical-id-grammar.
- Ordering: directories first, then files; within each, case-insensitive on `\\` (Windows), case-sensitive on `/` (Unix); tie-break by name. Mirror `compareFileTreeNodes`.
- `modifiedAt`: `symlink_metadata().modified()` → ISO `...Z` (millis), like memory store's `now_iso`.
- `sizeBytes`: file → `symlink_metadata().len()`; directory → `null`.
- Bounded recursion: cap depth (e.g., 32) and total nodes (e.g., 10_000) to avoid pathological trees; reject with `VALIDATION_ERROR` if exceeded.

## Atomic write (fs_util)

- `atomic_write(path: &Path, content: &[u8]) -> Result<()>`: temp file = `path.with_extension(".__nonacode_tmp_<random>")` in the SAME directory (same filesystem for atomic rename). `OpenOptions::new().create_new(true).write(true)` (no-clobber, no-follow — `create_new` on a symlink path fails if the path is a symlink? Actually `create_new` opens the path; if it's a symlink it'd follow — so FIRST check `symlink_metadata` that `path` is a regular file (not symlink) and the parent is a dir within scope). Write all bytes. `fs::rename(temp, path)` (atomic replace on same fs). On ANY error: `fs::remove_file(temp)` (ignore errors), return the error. Original untouched → `preserves_original_on_atomic_write_failure`.

## Path-authorization binding (fs_util + store)

- Every file op: `WorkspacePathScope::resolve_existing`/`resolve_new_child` (canonicalizes + contains). Then, because canonicalize FOLLOWS symlinks, for mutations re-validate the post-resolve path is still in-root via `strip_prefix` (it is, by construction). For `create_new`/`rename`/`remove`, the resolved canonical path is the syscall target — no re-resolution needed (the scope already canonicalized the parent). For the atomic-write temp, derive temp from the resolved canonical path (same dir) — already in-root.
- No-follow at syscall: use `symlink_metadata` for existence/kind checks (not `metadata` which follows). `create_new` doesn't follow (opens the final component create-new). `fs::rename` operates on the path (rename of the directory entry, doesn't follow).

## Error classification

- `Validation`: relative/traversal/outside-root/name invalid/root-mutation/over-1MiB/over-depth. `NotFound`: target absent. `Conflict`: new child exists. `IO_ERROR`: OS permission/IO failure. No raw path in messages (code-owned labels only: "workspace_entry", etc.). `CommandError::from_anyhow` wraps.

## TS / capabilities / composition / security policy

- Domain: `FileTreeCapabilities.source: 'mock-scenario' | 'filesystem'`, `persistence: 'memory' | 'filesystem'`, `content: 'deferred'`. `WorkspaceDocumentCapabilities.source/persistence` likewise; `save: 'explicit'` (unchanged). `fileTreeTauriCapabilities = { source:'filesystem', persistence:'filesystem', content:'deferred' }`, `workspaceDocumentTauriCapabilities = { source:'filesystem', persistence:'filesystem', save:'explicit' }`. Mock constants unchanged.
- `TauriFileTreeService`/`TauriWorkspaceDocumentService` return the Tauri constants from `getCapabilities()`/`capabilities`.
- Composition — **DECIDED (user, 2026-07-30): "Option A hardened"**. High-risk slots use the standard feature ternary: `isMock(config.features.fileTree) ? new MockFileTreeService(runtime, workspaceFileStore) : new TauriFileTreeService()` (same for `workspaceDocument`). The gate's `collectCompositionInventory` is extended to parse a `ConditionalExpression` initializer with two `NewExpression` branches: primary = `whenFalse` (real), `mockFallback` = `whenTrue` (mock); the policy pins BOTH ends and the check compares both (any shape or constructor/module mismatch → `high-risk-composition-implementation`). Rationale: the single composition root serves browser/jsdom too (all AppShell file-tree UI tests need Mock; desktop-only product direction does not remove that — jsdom/`pnpm dev` are dev infrastructure), and pinning both branches means supervision increases rather than loosens. The gate does not verify the condition text; routed/rolledBack composition tests + `resolveEffectiveDataSource` cover runtime routing. The feature-routing spec sentence "high-risk slots must keep their direct `const x = new Mock*(...)` form" (`feature-routing.md:17`) is rewritten in this task's spec-update step. Rollback remains: flip feature keys to `'mock'` (runtime) or git-revert policy+composition (composition-level).

## Test plan

- Rust `workspace_files` store tests: load (tree shape, no-follow, ordering, sizes/mtimes), create (file/dir, conflict, invalid name, root reject), rename (atomic, root reject, name invalid), delete (file/dir, root reject, not-found), document load (text/markdown/code UTF-8; binary→unsupported; >1MiB reject), document save (atomic, optimistic concurrency, 1MiB bound, external-modification stale, preserves-original-on-failure), and the 4 named denial tests + permission-error + symlink-escape. All use a temp workspace dir + `AppDatabase::open_at`.
- TS: mapper malformed + valid; transport exact commands + camelCase + poison + redaction (no path in errors); service capabilities.
- Security: `pnpm check:security` passes with updated policy; gate test fixture updated with fileTree/workspaceDocument feature keys + Tauri imports.
