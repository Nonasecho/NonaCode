# Skill Library Baseline For Task 2.3.1

## Frozen Contract Boundary

- In scope: `getCapabilities`, `load`, `setEnablement`.
- Deferred to 2.3.2: `loadPreview`, `importSkill`.
- Deferred to 2.3.3: `createSkill`, `validateSkill`, `packageSkill`, `deleteSkill`.
- Real Tauri composition must reject deferred methods locally and expose them as unavailable.

## Current Composition Gap

- `src/app/createAppServices.ts` constructs `MockSkillLibraryService` unconditionally.
- `src/app/runtimeConfig.ts` has no `skillLibrary` key.
- `SkillsLibraryView.tsx` labels the source as Mock/session-only and always exposes import/create/validate/package/delete/preview/Stage binding.
- `useSkillLibraryState.ts` automatically calls `loadPreview` after selection.

This is the same class of composition gap documented by Task 2.2.1: store/commands/adapters are not a completed slice until the runtime key, composition, UI capability truth, and rollback tests exist.

## Shared Mock Boundary

`MockSkillLibraryStore` is shared with Mock Stage Workflow and Mock ClawHub. Routing Skill Library to Tauri must not replace or hydrate that Mock store. Real Stage Workflow and ClawHub have later owner tasks, so their current mutations cannot be advertised as affecting the app-owned catalog.

## Selected Decisions

- Root: `AppDatabase::data_dir()/skills`, which is `~/.nonacode/skills` in production.
- Discovery: direct child directories only; `<id>/SKILL.md`; 100-item and 24,000-byte bounds.
- Parser: strict frontmatter subset implemented in-project; no new YAML dependency or executable interpretation.
- Links: reject root/child/file symlinks and Windows reparse points; canonical containment remains a second check.
- Invalid valid-ID entry: project as invalid/disabled with fixed diagnostic. Invalid IDs are skipped.
- Persistence: config v4 stores only revisions, fingerprints, enablement, and timestamps.
- Dependency diagnostics: bounded `healthDetail`; no new domain dependency field.
- Catalog revision changes only for membership; content and enablement changes increment target Skill revision.

## Validation Targets

- Filesystem: traversal is impossible from IPC; link/junction escape, oversized/non-UTF-8/unreadable files, invalid IDs, duplicate names, deterministic ordering, and entry isolation.
- State: fresh/reopen persistence, content change, membership change, semantic no-op, stale revision, invalid forced-disabled, dependency enable/disable guards, cycles.
- Boundary: malformed DTOs, exact command names, local unsupported methods, browser fallback, Tauri default, independent rollback, no Mock store synchronization.
- UI: no unsupported calls or controls in Tauri capability; complete existing surface remains in Mock.

