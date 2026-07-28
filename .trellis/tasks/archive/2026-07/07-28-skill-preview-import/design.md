# Skill Preview And Import - Technical Design

## Architecture Overview

```
UI (Skills panel)
  ↓ pickDirectory/pickFile via PlatformPort
  ↓ loadPreview/importSkill via SkillLibraryService
  ↓
TauriSkillLibraryService (desktop) / MockSkillLibraryService (browser)
  ↓ IPC: skill_library_load_preview / skill_library_import_skill
  ↓
Rust: skill_library commands module
  ↓
SkillLibraryStore { root: ~/.nonacode/skills }
  ├─ load_preview: bounded read from <id>/SKILL.md
  └─ import_skill: validate → atomic write → reconcile via load()
     ↓
AppDatabase (config.db v5)
  └─ skill_library_entry_state: (skill_id, revision, fingerprint, enabled, source, installed_at, updated_at)
```

## Data Flow

### loadPreview (read-only, no side effects)
1. UI calls `controller.loadPreview({ skillId, expectedSkillRevision })`
2. TauriSkillLibraryService invokes `skill_library_load_preview` IPC with DTO `{ skillId: string, expectedSkillRevision: number }`
3. Rust command validates input, looks up skill in reconciled catalog (from previous `load()`), asserts `expectedSkillRevision` matches
4. `SkillLibraryStore::load_preview` reads `~/.nonacode/skills/<skillId>/SKILL.md`:
   - Reuse `scan_manifest` internals: symlink_metadata → reject links → bounded read (≤24KB) → canonicalize → strip_prefix root containment
   - Parse manifest via `parse_manifest`
   - Return `SkillLibraryPreview { skillId, skillRevision, name, description, version, markdown: Option<String> }`
   - Broken/missing manifest → `markdown: None` (not error; catalog already marked `health: "invalid"`)
5. Rust returns DTO, mapper validates, UI renders preview panel

### importSkill (atomic write, reconcile after)
1. UI calls `directoryPort.pickDirectory('导入 Skill 目录')` or `directoryPort.pickFile('导入 Skill 文件', '.md')`
2. User picks source → UI calls `controller.importSkill({ action: 'import', expectedCatalogRevision, sourcePath })`
3. TauriSkillLibraryService invokes `skill_library_import_skill` IPC with DTO
4. Rust command validates input, checks catalog revision
5. `SkillLibraryStore::import_skill`:
   - Detect source type: if ends with `.md` → single-file; else → directory
   - Extract skill id from leaf: directory name, or filename without `.md`
   - Validate id via `validate_skill_id`
   - Read and parse manifest:
     - Directory: `<sourcePath>/SKILL.md`
     - File: `<sourcePath>` itself
   - Bounded read (≤24KB), canonicalize, validate manifest structure
   - Check collision: reject if id exists OR normalized name exists in current catalog
   - Check dependency cycles (if manifest declares dependencies)
   - Atomic write to `~/.nonacode/skills/<id>/SKILL.md`:
     - Create target dir `~/.nonacode/skills/<id>` if missing
     - Write manifest to temp file `~/.nonacode/skills/<id>/.SKILL.md.tmp`
     - Rename temp → `SKILL.md` (atomic on POSIX/Windows)
   - Transaction: insert/update `skill_library_entry_state` with `source='imported'`, `revision=1`, `enabled=false`, timestamp now
   - Call `load()` to reconcile full catalog → projects new entry
   - Return `SkillLibraryImportResult { catalogRevision: prev+1, skill: SkillLibraryItem }`
6. Rust returns DTO, mapper validates, UI merges result into snapshot, shows success message

## Security Boundaries

### Traversal Prevention
- **Input**: `sourcePath` from user picker (untrusted, ≤1024 chars, no NUL)
- **Validation**:
  1. `fs::canonicalize(sourcePath)` → reject if fails (broken symlink, non-existent)
  2. `fs::symlink_metadata(sourcePath)` → reject if `is_symlink()` or `is_reparse_point()` (Windows junction)
  3. For directory source: `fs::canonicalize(sourcePath/SKILL.md)` → `strip_prefix(canonicalized_source_dir)` must succeed
  4. Destination: `fs::canonicalize(~/.nonacode/skills)` as `root`, `fs::canonicalize(~/.nonacode/skills/<id>)` → `strip_prefix(root)` must succeed
- **Outcome**: imported manifest always resides beneath `~/.nonacode/skills`, never escapes to parent, never follows symlinks

### Atomic Write
- Stage to `.SKILL.md.tmp` inside target directory `~/.nonacode/skills/<id>/`
- Rename `.SKILL.md.tmp` → `SKILL.md` (atomic on both POSIX and Windows NTFS)
- On any failure before rename: temp file may exist but is ignored by scanner (not named `SKILL.md`)
- On process crash mid-rename: either old or new manifest is visible, never half-written

### Bounded Read
- Refuse files >24KB at metadata check, before reading content
- Refuse UTF-8 decode errors
- Refuse manifests without valid YAML frontmatter
- Refuse manifests with name/description/version exceeding length limits (see domain validators)

## Schema Change: source Column

### Migration 005_skill_library_source.sql
```sql
-- Add source column to distinguish local (app-scanned) vs. imported (user-installed)
ALTER TABLE skill_library_entry_state ADD COLUMN source TEXT NOT NULL DEFAULT 'local';
```

### Projection Change
**Before (2.3.1)**:
```rust
source: "local", // hardcoded constant
```

**After (2.3.2)**:
```rust
let source = row.get::<_, String>("source")?; // read from column
let source_ref: &'static str = match source.as_str() {
    "imported" => "imported",
    _ => "local", // default fallback for unknown values
};
```

### Upgrade Path
- Existing rows (2.3.1): `source` column missing → migration adds with `DEFAULT 'local'` → all existing skills are `"local"`
- New imports (2.3.2): `INSERT ... VALUES (..., 'imported', ...)`
- Downgrade: not supported (column persists but 2.3.1 code ignores it → no breaking change, just always projects `"local"`)

## Capability Matrix (updated)

| Capability | Mock (browser/fallback) | Tauri 2.3.1 | Tauri 2.3.2 |
|------------|-------------------------|-------------|-------------|
| adapter | "mock-scenario" | "tauri" | "tauri" |
| persistence | "session-only" | "config" | "config" |
| enablement | "simulated" | "persisted" | "persisted" |
| **preview** | **"fixture"** | **"unavailable"** | **"filesystem"** |
| **import** | **"simulated"** | **"unavailable"** | **"filesystem"** |
| filesystemAccess | "disabled" | "app-owned-read" | "app-owned-read-write" |
| authoring | "simulated" | "unavailable" | "unavailable" |
| validation | "simulated" | "unavailable" | "unavailable" |
| packaging | "simulated-artifact" | "unavailable" | "unavailable" |
| stageBinding | "workspace-simulated" | "unavailable" | "unavailable" |
| scope | "application" | "application" | "application" |

**Key changes**:
- `preview` flips from `"unavailable"` → `"filesystem"` in Tauri 2.3.2
- `import` flips from `"unavailable"` → `"filesystem"` in Tauri 2.3.2
- `filesystemAccess` updates from `"app-owned-read"` → `"app-owned-read-write"` to reflect import write capability
- Authoring methods (create/validate/package/delete) stay `"unavailable"` (Task 2.3.3)

## Composition Selection Logic

### createAppServices (src/app/createAppServices.ts)
```typescript
const platform = detectPlatform(); // 'browser' | 'electron'

const skillLibraryService = platform === 'electron'
  ? new TauriSkillLibraryService(tauriAdapter, mappers)
  : new MockSkillLibraryService(mockStore, runtime);
```

### Capability Surface Gating (already in place from 2.3.1)
```typescript
// UI: src/features/skills/useSkillLibraryState.ts
const surfaces = useMemo(() => 
  skillLibrarySurfaceCapabilities(snapshot.capabilities),
  [snapshot.capabilities]
);

// surfaces.preview: boolean (true if capability !== "unavailable")
// surfaces.import: boolean (true if capability !== "unavailable")

// Preview auto-load is gated:
useEffect(() => {
  if (active && selectedSkill && surfaces.preview) {
    void loadPreview(selectedSkill);
  }
}, [active, selectedSkill, surfaces.preview]);

// Import button is gated:
<Button disabled={!surfaces.import} onClick={importFromDirectory}>
  导入 Skill
</Button>
```

## PlatformPort Extension

### Contract (src/contracts/PlatformPort.ts)
```typescript
export interface DirectoryPort {
  pickDirectory(title: string): Promise<string | null>;
  pickFile(title: string, accept?: string): Promise<string | null>; // NEW
}
```

### BrowserPlatformPort
```typescript
async pickFile(_title: string, _accept?: string): Promise<string | null> {
  throw new AppError('UNSUPPORTED', 'File picker is not available in browser mode');
}
```

### ElectronPlatformPort
```typescript
async pickFile(title: string, accept?: string): Promise<string | null> {
  const { dialog } = await import('electron');
  const filters = accept
    ? [{ name: 'Markdown', extensions: [accept.replace('.', '')] }]
    : [];
  const result = await dialog.showOpenDialog({
    title,
    properties: ['openFile'],
    filters,
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
}
```

## UI Flow Updates

### Import Source Selection (src/features/skills/SkillLibraryPanel.tsx)
```tsx
// Option A: two separate buttons
<Button onClick={importFromDirectory}>从目录导入</Button>
<Button onClick={importFromFile}>从文件导入</Button>

// Option B: single button, detect extension (simpler, recommended)
<Button onClick={importSkill}>导入 Skill</Button>
// User picks via platform dialog (directory or file)
// Backend detects type from path
```

**Recommendation**: Option B (single entry point). User's platform dialog allows picking either directory or `.md` file. Backend `import_skill` detects type from path extension. Simpler UX, no new UI surface.

## Error Handling

### loadPreview Errors
- `VALIDATION_ERROR`: stale `expectedSkillRevision` → UI retries with fresh revision from snapshot
- `NOT_FOUND`: skill id not in catalog → UI shows "预览不可用" (should not happen if UI state is consistent)
- Success with `markdown: null` → UI shows "清单无效，无法预览"

### importSkill Errors
- `VALIDATION_ERROR`: catalog revision stale, or collision, or invalid manifest → UI shows error message, allows retry
- `NOT_FOUND`: source path vanished between picker and IPC call → UI shows "源路径不存在"
- Traversal/symlink rejection → `VALIDATION_ERROR: 'Invalid source path'`
- Filesystem errors (permission, disk full) → UI shows "导入失败: <message>"

## Testing Strategy

### Rust Unit Tests (src-tauri/src/services/skill_library/store.rs)
- `load_preview`: success, stale revision, missing skill, broken manifest (markdown: None)
- `import_skill`: directory source success, file source success, id collision, name collision, traversal attempt (canonical escape), symlink rejection, oversized manifest, invalid YAML, dependency cycle, atomic failure (mock filesystem error mid-write)

### TS Mapper Tests (src/adapters/tauri/mappers/skillLibraryMappers.test.ts)
- `decodeSkillLibraryPreviewInput`: valid, missing fields, wrong types
- `decodeSkillLibraryImportInput`: valid, missing fields, wrong types, sourcePath >1024 chars, sourcePath with NUL byte
- `encodeSkillLibraryPreview`: valid with markdown, valid with null markdown
- `encodeSkillLibraryImportResult`: valid

### Transport Tests (src/adapters/tauri/TauriSkillLibraryService.test.ts)
- `loadPreview`: success, IPC error, mapper error
- `importSkill`: success, IPC error, mapper error

### Composition Tests (src/app/createAppServices.test.ts)
- Desktop mode: `expect(services.skillLibrary).toBeInstanceOf(TauriSkillLibraryService)`
- Browser mode: `expect(services.skillLibrary).toBeInstanceOf(MockSkillLibraryService)`
- Per-feature rollback: force Mock for skillLibrary only → `expect(services.skillLibrary).toBeInstanceOf(MockSkillLibraryService)` while other services are Tauri

### Integration Tests (src-tauri/src/services/skill_library/mod.rs)
- End-to-end: import valid directory → `load()` → verify new skill in catalog with `source: "imported"`
- End-to-end: import valid file → same verification
- Collision: import same name twice → second import fails with `VALIDATION_ERROR`

### UI Manual Verification (before marking task complete)
1. Launch desktop app (Electron + Tauri backend)
2. Open Skills panel → verify capabilities show `preview: "filesystem"`, `import: "filesystem"`
3. Select a skill → verify preview loads real Markdown from `~/.nonacode/skills/<id>/SKILL.md`
4. Click import → pick a directory with `SKILL.md` → verify success, skill appears in list with `source: "imported"`
5. Click import → pick a `.md` file → verify success
6. Try importing duplicate → verify rejection with error message
7. Open `~/.nonacode/skills/` → verify imported skill directory and `SKILL.md` file exist
8. Launch in browser mode → verify capabilities show `preview: "fixture"`, `import: "simulated"` (Mock fallback)

## Rollout Safety

### Backward Compatibility
- Schema v4 → v5 is additive (new column with default), no breaking changes
- Old code (2.3.1) ignores `source` column → always projects `"local"` → safe downgrade path
- New code (2.3.2) reads `source` column → distinguishes local vs imported

### Rollback Plan
If import is broken in production:
1. Per-feature rollback: force Mock for skillLibrary service via `runtimeConfig.ts` override
2. Users fall back to Mock fixture-based import (simulated, session-only)
3. Fix Rust implementation, redeploy
4. Remove override, restore Tauri route

### Migration Failure Handling
- If v4→v5 migration fails (e.g., constraint violation): app refuses to start, logs error, user must restore backup or delete `~/.nonacode/config.db`
- Migration is idempotent: if column already exists, SQLite `ALTER TABLE ADD COLUMN` throws → caught by migration runner → skip
- Recovery fixture test proves v1→v5 path works (covers v4→v5 transition)

## Open Technical Questions (resolved inline)

- **Q**: Should `import_skill` validate dependency cycles before writing?  
  **A**: Yes. Parse manifest, extract `dependencies`, check against existing catalog's dependency graph (reuse `find_dependency_cycles` from 2.3.1), reject if adding this skill would introduce a cycle.

- **Q**: Should preview return stale metadata if revision changed between catalog load and preview call?  
  **A**: No. Preview asserts `expectedSkillRevision` matches the on-disk skill's current revision (from reconciled catalog). Stale revision → `VALIDATION_ERROR`. UI retries with fresh revision.

- **Q**: Should import allow overwriting an existing skill if version is newer?  
  **A**: No (per D2). Always reject collision. User must manually delete then import.
