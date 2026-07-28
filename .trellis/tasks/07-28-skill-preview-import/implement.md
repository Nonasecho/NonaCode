# Skill Preview And Import - Implementation Plan

## Execution Order

### Phase 1: Schema & Migration (foundational, no code dependencies)
- [x] 1.1. Write `src-tauri/src/db/migrations/config/005_skill_library_source.sql`
- [x] 1.2. Register migration in `src-tauri/src/db/migrations/mod.rs`
- [x] 1.3. Update recovery fixture and migration tests for v1→v5 upgrade path
- [x] 1.4. Run `cargo test db::migrations::tests` and `db::recovery` to verify migration

**Validation**: `cargo test --package nonacode --lib db::config::tests`

### Phase 2: Rust Store Implementation (core logic)
- [ ] 2.1. Add `load_preview` method to `SkillLibraryStore`
  - Reuse `scan_manifest` internals: bounded read, canonical containment, symlink rejection
  - Return `SkillLibraryPreview` struct (add to store.rs if not present)
  - Handle broken manifest → return preview with `markdown: None`
- [ ] 2.2. Add `import_skill` method to `SkillLibraryStore`
  - Detect source type: directory vs. single-file
  - Extract skill id from path leaf
  - Validate manifest, check collision, check dependency cycles
  - Atomic write: temp file + rename
  - Insert/update `skill_library_entry_state` with `source='imported'`
  - Call `load()` to reconcile
- [ ] 2.3. Update `project_entries` to read `source` column instead of hardcoding `"local"`
- [ ] 2.4. Add Rust unit tests for `load_preview` (success, stale revision, missing skill, broken manifest)
- [ ] 2.5. Add Rust unit tests for `import_skill` (directory, file, collision, traversal, symlink, oversized, invalid YAML, dependency cycle, atomic failure)

**Validation**: `cargo test --package nonacode --lib services::skill_library::tests`

### Phase 3: Rust Commands & IPC (transport layer)
- [ ] 3.1. Add `skill_library_load_preview` command in `src-tauri/src/commands/skill_library.rs`
  - Define input DTO struct with camelCase serde rename
  - Validate input, look up skill in catalog, call `store.load_preview()`
  - Define output DTO struct, serialize result
- [ ] 3.2. Add `skill_library_import_skill` command
  - Define input/output DTO structs
  - Validate input, call `store.import_skill()`, return result
- [ ] 3.3. Register both commands in `src-tauri/src/lib.rs` `generate_handler!` macro
- [ ] 3.4. Add Rust integration tests for commands (end-to-end: IPC input → store → IPC output)

**Validation**: `cargo test --package nonacode --lib commands::skill_library::tests`

### Phase 4: TypeScript Mappers & Transport (frontend IPC layer)
- [ ] 4.1. Add `decodeSkillLibraryPreviewInput` mapper in `src/adapters/tauri/mappers/skillLibraryMappers.ts`
- [ ] 4.2. Add `encodeSkillLibraryPreview` mapper (handle `markdown: string | null`)
- [ ] 4.3. Add `decodeSkillLibraryImportInput` mapper
- [ ] 4.4. Add `encodeSkillLibraryImportResult` mapper
- [ ] 4.5. Implement `loadPreview` in `TauriSkillLibraryService` (invoke IPC, map response)
- [ ] 4.6. Implement `importSkill` in `TauriSkillLibraryService`
- [ ] 4.7. Add mapper tests in `skillLibraryMappers.test.ts` (valid, missing fields, wrong types)
- [ ] 4.8. Add transport tests in `TauriSkillLibraryService.test.ts` (success, IPC error, mapper error)

**Validation**: `pnpm test src/adapters/tauri`

### Phase 5: PlatformPort Extension (UI platform layer)
- [ ] 5.1. Add `pickFile(title: string, accept?: string): Promise<string | null>` to `DirectoryPort` interface in `src/contracts/PlatformPort.ts`
- [ ] 5.2. Implement `pickFile` in `BrowserPlatformPort` (throw `UNSUPPORTED`)
- [ ] 5.3. Implement `pickFile` in `ElectronPlatformPort` (delegate to `dialog.showOpenDialog`)
- [ ] 5.4. Add tests for `pickFile` in both implementations

**Validation**: `pnpm test src/ports/platform`

### Phase 6: Capability Update & Composition (service selection)
- [ ] 6.1. Update `tauri_capabilities()` in `src-tauri/src/services/skill_library/store.rs`:
  - `preview: "filesystem"` (was `"unavailable"`)
  - `import: "filesystem"` (was `"unavailable"`)
  - `filesystem_access: "app-owned-read-write"` (was `"app-owned-read"`)
- [ ] 6.2. Add Tauri 2.3.2 capability combination to `skillLibraryCapabilitiesMatch` whitelist in `src/domain/skillLibrary.ts`
- [ ] 6.3. Verify `skillLibrarySurfaceCapabilities` correctly derives `surfaces.preview` and `surfaces.import` from new capabilities
- [ ] 6.4. Add composition tests in `createAppServices.test.ts`:
  - Desktop mode → `instanceof TauriSkillLibraryService`
  - Browser mode → `instanceof MockSkillLibraryService`
  - Per-feature rollback to Mock → `instanceof MockSkillLibraryService`

**Validation**: `pnpm test src/app/createAppServices.test.ts && pnpm test src/domain/skillLibrary.test.ts`

### Phase 7: UI Integration (optional: keep existing single-button flow)
- [ ] 7.1. Verify existing `importFromDirectory` flow in `useSkillLibraryState.ts` works with both directory and file picks (backend auto-detects)
- [ ] 7.2. (Optional) Add separate `importFromFile` method if dual-button UI is desired
- [ ] 7.3. Verify preview auto-load triggers when `surfaces.preview` is true
- [ ] 7.4. Verify import button is enabled when `surfaces.import` is true

**Validation**: Manual UI test (see Phase 9)

### Phase 8: Documentation & Specs Update
- [ ] 8.1. Update `BACKEND_ROADMAP.md`:
  - Mark Task 2.3.2 status as `completed`
  - Update command list: add `skill_library_load_preview`, `skill_library_import_skill`
  - Update service status: mark preview/import as `✅ Tauri + Mock`
  - Set next-task pointer to Task 2.3.3
- [ ] 8.2. Update `.trellis/spec/backend/skill-library.md` (if exists): document loadPreview/importSkill behavior, traversal guards, atomic write
- [ ] 8.3. Update security policy inventory (if new attack surfaces beyond existing filesystem access)

**Validation**: `pnpm run verify:roadmap && py -3 ./.trellis/scripts/validate.py`

### Phase 9: Manual Verification (critical: no false-complete)
**Desktop mode (Electron + Tauri)**:
- [ ] 9.1. Launch app, open Skills panel
- [ ] 9.2. Verify capabilities show `preview: "filesystem"`, `import: "filesystem"` (check via React DevTools or console log)
- [ ] 9.3. Select a skill → verify preview panel shows real Markdown from `~/.nonacode/skills/<id>/SKILL.md` (not fixture text)
- [ ] 9.4. Click import → pick a directory with `SKILL.md` → verify success, skill appears with `source: "imported"`, catalog revision +1
- [ ] 9.5. Click import → pick a `.md` file → verify success
- [ ] 9.6. Try importing duplicate (same id or name) → verify rejection with error message
- [ ] 9.7. Open `~/.nonacode/skills/` in file explorer → verify imported skill directory and `SKILL.md` exist
- [ ] 9.8. Check `~/.nonacode/config.db` → verify `skill_library_entry_state` has `source='imported'` rows

**Browser mode (Mock fallback)**:
- [ ] 9.9. Launch app in browser (or force Mock via runtimeConfig override)
- [ ] 9.10. Verify capabilities show `preview: "fixture"`, `import: "simulated"` (Mock)
- [ ] 9.11. Verify preview shows fixture Markdown (not real filesystem)
- [ ] 9.12. Verify import uses fixture-based candidate matching (not real filesystem)

**CRITICAL**: If 9.3-9.8 fail (UI still shows Mock data in desktop mode), DO NOT mark task complete. Investigate composition selection, capability projection, or IPC wiring.

### Phase 10: Full Gate Pass
- [ ] 10.1. `pnpm test` (all TS tests pass)
- [ ] 10.2. `pnpm build` (no build errors)
- [ ] 10.3. `pnpm check:security` (no new vulnerabilities)
- [ ] 10.4. `pnpm check:hardcoding` (no hardcoded secrets)
- [ ] 10.5. `pnpm tsc` (no type errors)
- [ ] 10.6. `cargo fmt` (Rust formatted)
- [ ] 10.7. `cargo clippy` (no Rust warnings)
- [ ] 10.8. `cargo test` (all Rust tests pass)
- [ ] 10.9. `pnpm run verify:roadmap` (roadmap contract verifier passes)
- [ ] 10.10. `py -3 ./.trellis/scripts/validate.py` (Trellis validation passes)
- [ ] 10.11. Whitespace check (no trailing whitespace, final newline in all text files)

### Phase 11: Commit & Archive
- [ ] 11.1. Stage all changes: `git add -A`
- [ ] 11.2. Commit: `git commit -m "feat(skill-library): implement preview and import (Task 2.3.2)

Adds filesystem-backed preview and import to Skill Library in Tauri mode.

- loadPreview: reads bounded Markdown from ~/.nonacode/skills/<id>/SKILL.md
- importSkill: atomically installs directory or single-file .md source
- Migration 005: adds 'source' column (local vs. imported)
- PlatformPort: adds pickFile for single-file import
- Capabilities: preview/import flip from 'unavailable' to 'filesystem' in Tauri
- Composition tests: assert TauriSkillLibraryService in desktop, Mock in browser

Ref: .trellis/tasks/07-28-skill-preview-import/prd.md
Ref: BACKEND_ROADMAP.md Task 2.3.2"`
- [ ] 11.3. Fast-forward to master: `git checkout master && git merge --ff-only <branch> && git checkout <branch>`
- [ ] 11.4. Do NOT push to remote
- [ ] 11.5. Archive task: `py -3 ./.trellis/scripts/task.py archive`
- [ ] 11.6. Add journal entry in `.trellis/workspace/master/journal-1.md`

## Critical Path Dependencies

```
1 (Schema) → 2.3 (Projection reads source column)
2 (Rust Store) → 3 (Rust Commands)
3 (Rust Commands) → 4 (TS Transport)
4 (TS Transport) → 6 (Composition)
6 (Composition) → 9 (Manual Verification)
9 (Manual Verification) → 10 (Full Gates) → 11 (Commit)

5 (PlatformPort) is parallel to 2-4, can be done anytime before 9
7 (UI Integration) is parallel to 6, can be done anytime before 9
8 (Docs) is parallel to all, can be done anytime before 11
```

## Risky Steps (extra care required)

- **2.2 (import_skill atomic write)**: Test temp file + rename carefully. Mock filesystem errors to verify rollback.
- **2.3 (source column projection)**: Verify existing rows default to 'local', imported rows are 'imported'. Check recovery fixture.
- **3.3 (command registration)**: Verify both commands appear in `generate_handler!` list. Easy to forget.
- **6.1 (capability update)**: Do NOT update Mock capabilities. Only update Tauri `tauri_capabilities()` function.
- **9 (manual verification)**: This is the false-complete prevention gate. If preview/import still use Mock data in desktop mode, stop and debug before marking complete.

## Rollback Points

- After 1.4: schema migration tested but not yet used by code → safe to revert migration
- After 2.5: Rust store tested but not exposed via IPC → safe to revert store changes
- After 4.8: Tauri service implemented but not selected by composition → safe to revert transport
- After 6.4: composition tests pass, capability updated → per-feature rollback available if production issues arise

## Time Estimates (for context, not binding)

- Phase 1: 30 min (schema + migration test)
- Phase 2: 2-3 hours (store logic + tests)
- Phase 3: 1 hour (commands + IPC tests)
- Phase 4: 1.5 hours (mappers + transport tests)
- Phase 5: 30 min (PlatformPort extension)
- Phase 6: 45 min (capability + composition tests)
- Phase 7: 15 min (UI verification)
- Phase 8: 30 min (docs update)
- Phase 9: 30 min (manual verification)
- Phase 10: 30 min (full gates)
- Phase 11: 15 min (commit + archive)

**Total**: ~8-9 hours (conservative estimate including debugging)

## Next Steps

Run `py -3 ./.trellis/scripts/task.py start` to mark task as `in_progress`, then begin Phase 1.
