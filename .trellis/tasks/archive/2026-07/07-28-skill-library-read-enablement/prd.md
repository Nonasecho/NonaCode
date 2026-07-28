# Skill Library Read And Enablement (Task 2.3.1)

## Goal

Make the Skills workspace read a real, app-owned Skill catalog in desktop/Tauri mode and persist user-controlled enablement in `config.sqlite3`. A malformed or hostile entry must not break the rest of the catalog, and the UI must expose only the methods implemented by this slice.

## Background And Confirmed Facts

- The exact in-scope contract methods are `getCapabilities`, `load`, and `setEnablement`.
- Production composition currently always constructs `MockSkillLibraryService`, so desktop users see fixtures and Mock-only actions even when the global data source is Tauri.
- The existing Mock Skill store is also consumed by Mock Stage Workflow and ClawHub. This task must not copy a real filesystem catalog into that store or imply those future services share persisted Skill state.
- The NonaCode app-data root is `~/.nonacode`; the real catalog root for this task is `~/.nonacode/skills`.
- Task 2.3.2 owns `loadPreview` and `importSkill`. Task 2.3.3 owns `createSkill`, `validateSkill`, `packageSkill`, and `deleteSkill`.

## Requirements

### R1. Safe App-Owned Filesystem Catalog

- Create/read only the app-owned `~/.nonacode/skills` root; do not scan `.claude`, `.codex`, workspace, or arbitrary user directories.
- Scan at most 100 direct child directories in deterministic name order. A candidate is `<skill-id>/SKILL.md`; nested discovery is out of scope.
- Accept only canonical Skill directory IDs matching the existing domain ID grammar and length bound.
- Reject/skip directory links, file links, junction/reparse-point escapes, non-files, unreadable entries, oversized files, and non-UTF-8 files without following them.
- Bound `SKILL.md` to 24,000 UTF-8 bytes for this read slice. Files are read as metadata only; Markdown is never executed or returned as preview.
- Parse a strict YAML-frontmatter subset delimited by `---`: required `name` and `description`; optional `version`, `tags`, `dependencies`, `enabled-by-default`. Scalars are plain or quoted strings; list fields are inline arrays or dash lists. Unknown keys are ignored. No YAML aliases, tags, multiline scalars, or object values are interpreted.

### R2. Isolation, Identity, And Diagnostics

- One malformed Skill never fails the catalog load. A candidate with a valid directory ID is projected as `health: invalid`, `enabled: false`, and a fixed code-owned diagnostic that does not include an absolute path, raw parser text, or file contents.
- Invalid directory IDs and duplicate case-insensitive directory IDs are skipped because they cannot be represented safely by the current domain contract.
- Duplicate case-insensitive Skill names do not invalidate the snapshot: the later deterministic entry is projected invalid with a code-owned duplicate-name diagnostic and a safe unique display name derived from its ID.
- `dependencies` contains canonical Skill IDs. Missing, disabled, or invalid dependencies project `needs-attention`; cycles project every member `invalid` and force them disabled.
- Enabling requires every dependency to exist, be non-invalid, and already be enabled. Disabling is rejected while an enabled Skill depends on the target.
- Dependency details are exposed only through bounded `healthDetail`; this task does not add a new contract field.

### R3. Config Persistence And Reconciliation

- Add the next config migration (v4) with one singleton catalog state and one row per Skill ID containing revision, content fingerprint, enabled state, and timestamps.
- On load, scan first, then reconcile membership/fingerprints in one config transaction. New entries start at revision 1; changed filesystem content increments only that Skill revision; membership add/remove increments catalog revision exactly once per reconciliation.
- Enablement changes increment only the target Skill revision and preserve catalog revision, matching `mergeSkillLibraryEnablementResult`.
- Invalid/cyclic Skills are persisted disabled. A semantic no-op keeps all revisions stable.
- Enablement and revision state survive process/database reopen. Removed entries are deleted from config state; returning entries begin as new entries.

### R4. IPC, Mapping, And Honest Capabilities

- Add thin commands `skill_library_load` and `skill_library_set_enablement`; register both in `generate_handler!`.
- Add explicit camelCase wire DTOs, mapper validation from `unknown`, detached projection, exact command/argument transport tests, and safe error normalization.
- Add a `skillLibrary` runtime feature key and `TauriSkillLibraryService`; desktop defaults to Tauri, browser requests fall back to Mock, and the feature can independently roll back to Mock.
- Tauri capabilities report app-owned filesystem catalog, config persistence, and persisted enablement. Preview, import, authoring, validation, packaging, deletion, package execution, network access, and Stage binding report unavailable.
- The Tauri service implements out-of-scope methods as fixed safe `UNSUPPORTED` errors and must never invoke an IPC command for them.

### R5. Capability-Driven UI And State

- Remove fixed `Mock` / `会话内` copy. Header, descriptions, and empty states derive from capabilities.
- Do not auto-call `loadPreview` when preview capability is unavailable.
- Hide or disable directory import, creation, validation, packaging, deletion, preview, and Stage binding when the corresponding capability is unavailable.
- Keep refresh, filtering, selection, health diagnostics, and persisted enable/disable available in the real route.
- Mock behavior and its full authoring surface remain covered and available when the feature route is Mock.

### R6. Upgrade, Recovery, Documentation, And Delivery

- Add focused config v3-to-v4 migration evidence preserving existing workspace, Provider, and Agent rows.
- Keep the global recovery fixture source at config v1; update latest version and assertions to prove Skill tables/state after upgrade and restore.
- Update backend specs, security routing inventory/tests, roadmap command/feature/database/service status, Task 2.3.1 status, and next-task pointer.
- Run focused tests followed by complete frontend, Rust, security, hardcoding, contract, roadmap, Trellis, and whitespace gates.
- Stage only task-owned files, create a coherent feature commit, fast-forward local `master`, do not push, then archive and journal. Goal mode waives the extra Trellis confirmation prompt but not the exact staging inventory.

## Acceptance Criteria

- [ ] A fresh desktop database exposes an empty real catalog rooted at `~/.nonacode/skills`, not fixtures; valid `SKILL.md` entries load deterministically.
- [ ] Broken manifests, invalid UTF-8, oversized files, links/junctions, invalid IDs, duplicate names, and one-entry I/O failures are isolated without leaking paths/content or failing valid entries.
- [ ] Dependency diagnostics cover missing, disabled, invalid, and cyclic dependencies; enable/disable guards enforce the dependency graph.
- [ ] Reconciliation and enablement revisions follow the specified semantics and persist across reopen; semantic no-ops do not write.
- [ ] Rust command/store tests, TS mapper/transport tests, composition/browser-fallback tests, and both Mock/Tauri UI tests pass.
- [ ] Tauri never calls unsupported preview/import/authoring/validation/packaging/delete IPC, and unavailable controls/sections are absent from the real UI.
- [ ] Config v3 upgrades to v4 while preserving existing aggregates; the v1 recovery fixture upgrades/restores to v4 with representative Skill state.
- [ ] Security policy, backend specs, roadmap counts/status/next pointer, Trellis validation, and full repository gates are current and green.
- [ ] One task-owned work commit is fast-forwarded into local `master` without push, followed by Trellis archive/journal bookkeeping.

## Out Of Scope

- Previewing or returning Markdown source, importing packages, creating/editing/validating/packaging/deleting Skill directories, or executing Skill content.
- Scanning external tool directories, workspaces, arbitrary paths, network catalogs, or ClawHub.
- Persisting raw Markdown, raw manifests, absolute paths, parser errors, or dependency arrays in config SQLite.
- Rewiring Mock Stage Workflow or Mock ClawHub to the real catalog; real Stage binding remains unavailable until its owner task.
- Adding Tauri filesystem plugins/permissions, down migrations, or live database replacement.

