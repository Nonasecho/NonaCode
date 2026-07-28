# Skill Preview And Import (Task 2.3.2)

## Goal

Make Skill preview and import read and write the real app-owned filesystem catalog in desktop/Tauri mode, so the Skills UI shows real Markdown previews and can install a Skill from a local source into `~/.nonacode/skills`. Must be truly end-to-end (composition selects Tauri, capability surfaces flip from `unavailable` to available, desktop/browser/per-feature rollback all tested) — no repeat of the Agent Catalog false-complete.

## Background And Confirmed Facts

- In-scope contract methods: `loadPreview(input)`, `importSkill(input)`. The other six (`createSkill`, `validateSkill`, `packageSkill`, `deleteSkill`, plus 2.3.1's `load`/`setEnablement`/`getCapabilities`) stay as-is.
- `SkillLibraryPreviewInput = { skillId, expectedSkillRevision }`; `SkillLibraryPreview = { skillId, skillRevision, name, description, version, markdown: string | null }`. The `markdown` field is already `string | null` and `SKILL_LIBRARY_PREVIEW_MAX_LENGTH = 24_000` is already the bound — the contract already supports returning bounded Markdown. 2.3.1 deliberately did not return it; 2.3.2 is the task that does.
- `SkillLibraryImportInput = { action: 'import', expectedCatalogRevision, sourcePath: string }` (`sourcePath` ≤ 1024 chars, trimmed, no NUL). `SkillLibraryImportResult = { catalogRevision, skill }` — note the result has NO preview field (unlike create/validate). `mergeSkillLibraryImportResult` requires `result.catalogRevision === snapshot.catalogRevision + 1` and `result.skill.source === 'imported'`.
- The 2.3.1 Rust route projects every item as `source: "local"`. Mock import projects `source: "imported"`. So the Rust route must learn to persist/emit `source: "imported"` for imported skills — the 2.3.1 schema projected source as a constant `"local"`; import needs a per-entry source distinction. This is a schema/projection change to investigate.
- Mock `importSkill`: `sourcePath` is a directory path; `selectCandidate` matches the path leaf against fixture candidates. UI calls `directoryPort.pickDirectory('导入 Skill 目录')` then passes the path as `sourcePath`. No file picker exists (`PlatformPort` exposes only `directory` and `confirm`).
- Mock conflict policy: `beginImport` rejects with `VALIDATION_ERROR` if any existing skill shares the normalized name ("already in the library"). No overwrite, no version upgrade. Mock generates an opaque skill id via `runtime.nextId('skill')`.
- `loadPreview` in Mock: finds skill by id, asserts `expectedSkillRevision` matches, returns stored preview; stale revision → `VALIDATION_ERROR`; missing preview → `NOT_FOUND`. UI auto-calls `loadPreview` on selection when `surfaces.preview` is true (already gated in 2.3.1).
- 2.3.1 Rust scanner already has all primitives this task needs: `~/.nonacode/skills` code-owned root, `validate_skill_id`, `validate_real_directory` (symlink/reparse rejection), canonical-root containment via `strip_prefix`, `MAX_MANIFEST_BYTES = 24_000`, strict UTF-8, the strict YAML-frontmatter `parse_manifest`, and a deterministic `fingerprint`. Preview can reuse `scan_manifest`'s bounded file read; import must add a safe write path.
- 2.3.1 config v4 `skill_library_entry_state(skill_id, revision, content_fingerprint, enabled, installed_at, updated_at)` stores no markdown, no manifest, no path. Preview reads from disk at call time; import writes to disk then lets `load()` reconcile.
- 2.3.1 capability union is whitelist-validated over exactly two combinations (Mock, Tauri-2.3.1). 2.3.2 must add a third supported combination where `preview` and `import` flip available; `skillLibraryCapabilitiesMatch` and `skillLibrarySurfaceCapabilities` are the extension points. The UI is already surface-gated, so flipping the capability surfaces the controls — the real work is the Tauri service delivering true data and the Rust write path.
- Hard constraint from user: no false-complete — `createAppServices` must select `TauriSkillLibraryService`, capabilities must reflect the real route, and desktop/browser/per-feature-rollback composition tests must assert the concrete selected service.

## Requirements

### R1. loadPreview (read, side-effect-free)
- `skill_library_load_preview(input)` reads `<id>/SKILL.md` from the app-owned root at call time, reuses the 2.3.1 bounded read + canonical containment + symlink rejection, returns bounded Markdown (≤ 24KB) plus the manifest metadata projection (`name`, `description`, `version` re-parsed from the on-disk manifest, matching the skill item).
- No writes, no config touch, no reconciliation. Stale `expectedSkillRevision` → `VALIDATION_ERROR`; missing skill → `NOT_FOUND`; broken/unreadable manifest → return preview with `markdown: null` (not an error; the skill item already reflects `health: "invalid"`).
- Must not leak absolute paths or raw parser text into errors or tracing.
- Rust: add `SkillLibraryStore::load_preview(&self, skill_id, expected_revision) -> Result<SkillLibraryPreview>`. Reuse `scan_manifest` internals for bounded read, but return the full preview struct instead of `ScannedSkill`.

### R2. importSkill (write, safe)
- Accept directory or single-file source. Derive skill id from the path leaf (directory name, or filename without `.md` extension), validate via `validate_skill_id`.
- Directory source: expect `<dir>/SKILL.md`; single-file source: treat the `.md` file itself as the manifest.
- Validate the source as a well-formed Skill package (manifest parseable, id/name/description/version within bounds, no dependency cycles against existing catalog), reject if id or normalized name already exists in the catalog (`VALIDATION_ERROR: 'Skill already exists in the library'`).
- Atomically install into `~/.nonacode/skills/<id>/SKILL.md`: create target directory, write manifest file staged to temp then renamed, ensure no half-written entry on failure.
- Traverse prevention: canonicalize source and destination, reject symlinks/reparse/junction, enforce destination stays beneath the canonical app root.
- After successful write, call `load()` to reconcile; the new entry will be projected with `source: "imported"`, `revision: 1`, `enabled: false`. Catalog revision bumps +1.
- No network, no process, no new Tauri filesystem plugin/permission.
- Rust: add `SkillLibraryStore::import_skill(&self, db, source_path, expected_catalog_revision) -> Result<SkillLibraryImportResult>`. Must distinguish directory vs. file source, extract manifest, validate, write atomically, then delegate to existing `load()`.

### R2.1. source field persistence (schema change)
- 2.3.1 projected every skill as `source: "local"` (hardcoded constant). Import requires distinguishing `"local"` (app-owned, scanned at startup) vs. `"imported"` (user-installed from external source).
- Solution: add `source TEXT NOT NULL DEFAULT 'local'` column to `skill_library_entry_state` in a new migration (`005_skill_library_source.sql`). Existing rows default to `'local'`; import writes `'imported'`. Projection reads the column instead of hardcoding.
- Recovery fixture: stays at config v1, migrates forward through v4 → v5. Verify the new column appears and defaults correctly.

### R3. PlatformPort contract extension
- Add `pickFile(title: string, accept?: string): Promise<string | null>` to `PlatformPort`, alongside the existing `pickDirectory`. Returns absolute path to selected file, or `null` if cancelled.
- `BrowserPlatformPort`: throws `UNSUPPORTED` (no file picker in browser).
- `ElectronPlatformPort`: delegates to Electron's `dialog.showOpenDialog` with `properties: ['openFile']`, filters by `accept` if provided.
- UI: `importFromDirectory` flow splits: if user wants directory import, call `pickDirectory`; if single-file, call `pickFile('导入 Skill 文件', '.md')`. The UI must offer both choices (e.g., two buttons or a dropdown), or auto-detect from the picked path extension (simpler: directory picker remains primary, file picker is secondary/advanced).

### R4. IPC, capabilities, composition, UI
- Add `skill_library_load_preview` and `skill_library_import_skill` commands; register both in `generate_handler!`. Explicit camelCase DTOs; mapper decodes from `unknown`; transport + mapper tests cover malformed payloads.
- Flip `preview` and `import` capabilities to `"filesystem"` (was `"unavailable"`) in the Tauri-2.3.2 combination; keep Mock combination `"fixture"` / `"simulated"` unchanged. `TauriSkillLibraryService` implements both methods for real; the four authoring methods (create/validate/package/delete) stay local `UNSUPPORTED`, never invoking IPC.
- Composition: desktop default selects Tauri; browser falls back to Mock without instantiating Tauri adapters; per-feature rollback to Mock tested independently. Add explicit composition tests asserting `instanceof TauriSkillLibraryService` in desktop mode, `instanceof MockSkillLibraryService` in browser mode.
- UI already gates on `surfaces.preview`/`surfaces.import` (2.3.1); verify the real route surfaces preview auto-load and the import action (directory + file), with both Mock and Tauri capability tests. Mock continues to use `directoryPort.pickDirectory` and fixture-based matching; Tauri uses real picker + filesystem validation.

### R5. Upgrade, recovery, docs, delivery
- Add migration `005_skill_library_source.sql`: `ALTER TABLE skill_library_entry_state ADD COLUMN source TEXT NOT NULL DEFAULT 'local'`. Existing rows default to `'local'`; import writes `'imported'`. Update schema version to 5.
- Recovery fixture: stays at config v1 source, upgrades through v5. Add test asserting the `source` column exists and defaults correctly after migration.
- Update backend specs (`BACKEND_ROADMAP.md`, `.trellis/spec/backend/*.md`), security policy inventory (if new attack surfaces), Task 2.3.2 status, next-task pointer (Task 2.3.3 for authoring methods).
- Full gates: `pnpm test && pnpm build && pnpm check:security && pnpm check:hardcoding && pnpm tsc`; `cargo fmt && cargo clippy && cargo test`; contract + roadmap verifiers; `py -3 ./.trellis/scripts/validate.py`; whitespace check.
- Delivery: one task-owned work commit fast-forwarded into local `master` without push, then `task.py archive` + journal entry.

## Acceptance Criteria

- [ ] `loadPreview` returns real bounded Markdown (≤24KB) from `~/.nonacode/skills/<id>/SKILL.md` with no side effects; stale revision → `VALIDATION_ERROR`; missing skill → `NOT_FOUND`; broken manifest → preview with `markdown: null`.
- [ ] `importSkill` accepts both directory (`<dir>/SKILL.md`) and single-file (`.md`) sources, derives skill id from path leaf, validates manifest, rejects id/name collision, and atomically installs into `~/.nonacode/skills/<id>/SKILL.md`.
- [ ] Import traversal/symlink/junction/oversized/invalid-manifest attempts are rejected with no half-written entry; catalog revision bumps +1 on success.
- [ ] New `source` column in `skill_library_entry_state` defaults to `'local'` for existing rows; imported skills persist `source: 'imported'` and project correctly in UI.
- [ ] Migration `005_skill_library_source.sql` and recovery fixture upgrade from v1 → v5 without data loss.
- [ ] `PlatformPort.pickFile` is added and works in Electron; throws `UNSUPPORTED` in browser.
- [ ] Tauri capabilities report `preview: "filesystem"` and `import: "filesystem"` (was `"unavailable"`); Mock stays `"fixture"` / `"simulated"`; authoring methods stay `"unavailable"` in both.
- [ ] Composition tests assert `TauriSkillLibraryService` in desktop, `MockSkillLibraryService` in browser, and per-feature rollback works independently.
- [ ] UI surfaces preview auto-load and import (directory + file) actions when capabilities allow; both Mock and Tauri paths are tested.
- [ ] Rust store tests cover `load_preview` (success, stale revision, missing skill, broken manifest) and `import_skill` (directory, file, collision, traversal, invalid manifest, atomic failure).
- [ ] TS mapper/transport tests cover malformed DTOs for both commands.
- [ ] Commands registered in `generate_handler!`; both appear in `lib.rs` invoke handler.
- [ ] Backend specs, security policy, roadmap, Task 2.3.2 status, and Trellis validation are current and green.
- [ ] All gates pass: `pnpm test && pnpm build && pnpm check:security && pnpm check:hardcoding && pnpm tsc`; `cargo fmt && cargo clippy && cargo test`; contract/roadmap verifiers; whitespace.
- [ ] One task-owned work commit fast-forwarded into local `master` without push, then Trellis archive/journal.

## Out Of Scope

- `createSkill`, `validateSkill`, `packageSkill`, `deleteSkill` (Task 2.3.3 — authoring methods stay `UNSUPPORTED` in this task).
- Scanning external tool directories, network catalogs, or ClawHub (Task 8.3.1).
- Persisting raw Markdown, absolute paths, or manifest payloads in config SQLite (preview reads from disk at call time).
- Rewiring Mock Stage Workflow or Mock ClawHub to the real catalog.
- Down migrations, live database replacement, or automatic conflict resolution (overwrite/version-upgrade).
- Tauri filesystem plugins/permissions beyond what `std::fs` provides in the app-owned root.
- Archive/zip package format support (both directory and single-file `.md` are in scope; compressed packages are out).
- Import progress UI, batch import, or import history/undo.

## Resolved Design Decisions

- **D1 (import source shape)**: Both directory and single-file `.md` are supported. Directory import points to `<dir>/SKILL.md`; single-file import treats the `.md` file itself as the manifest. Skill id is derived from the source path leaf (directory name or filename without extension), validated via `validate_skill_id`. This decision requires adding a file picker to `PlatformPort` and dual validation paths in Rust, but provides maximum flexibility without breaking the existing directory-based UI flow.
  
- **D2 (conflict policy)**: Reject on id or name collision with `VALIDATION_ERROR: 'Skill already exists in the library'`, matching Mock behavior. No overwrite, no version comparison. User must manually delete the existing Skill before importing a replacement, or rename the import source to install both versions side-by-side. This is the safest policy: no transaction rollback complexity, no data loss, no ambiguous version semantics.
