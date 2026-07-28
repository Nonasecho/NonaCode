# Skill Authoring And Packaging (Task 2.3.3)

## Goal

Make the remaining current SkillLibraryService methods usable through the real desktop/Tauri route: createSkill, validateSkill, packageSkill, and deleteSkill. The completed read, enablement, preview, and import routes must retain their independent Mock fallback and their existing security boundary.

## Confirmed Boundary

- Exact contract methods in scope: createSkill, validateSkill, packageSkill, and deleteSkill from src/contracts/SkillLibraryService.ts.
- Existing desktop data root is app-owned data_dir/skills. It already has bounded scanning, strict frontmatter parsing, config-backed revisions, and a Tauri feature route.
- The current config schema is v5. Validation must survive a reload, so implementation needs an additive config migration after re-checking the migration list immediately before writing it.
- StageWorkflow is still Mock-only. Its fixture bindings must not be synchronized into the real Skill catalog or treated as persisted Tauri data. Delete therefore checks real catalog dependency references; a real workflow-reference source belongs to the later Stage Workflow slice.
- No user-selected package destination, download, or artifact-path field exists in the current contract. A package is an opaque app-owned filesystem artifact that can be fed back to the existing import path in store-level tests without exposing an absolute path.

## Requirements

### R1. Create a real, valid Skill atomically

- Validate the complete create input on both boundaries, including UTF-16-compatible bounds, canonical identifiers, semantic versions, tags, and authored Markdown.
- Build a canonical SKILL.md frontmatter envelope from the supplied metadata and preserve the supplied Markdown as the authored body. Reject values that cannot be represented safely in the bounded manifest grammar.
- Check expectedCatalogRevision, catalog capacity, identifier collision, and normalized-name collision before publishing a new entry.
- Stage the directory and manifest inside the app-owned root, then atomically publish it. Failed creation must clean up its staging output and leave no catalog entry.
- Reconcile the config state after publication; return a local, disabled, revision-1 Skill and the caller-supplied preview body required by the current domain correspondence rule.

### R2. Persist explicit validation results

- Add a narrowly scoped additive config migration for validation fingerprint, status, and timestamp/state required to retain an explicit validation result across reloads.
- Validate the current bounded on-disk manifest/body, return a stable report using the existing contract diagnostic codes, and update only the target Skill revision and health projection. A validation must not change catalog membership.
- Clear an obsolete validation outcome whenever the manifest fingerprint changes. Invalid validation disables a user-controlled Skill; a valid or warning result remains safe under the existing enablement/dependency rules.
- Do not run user-authored content, execute Markdown, or expose raw Markdown/path/parser errors through IPC, logs, or UI errors.

### R3. Produce a real, bounded package artifact

- Package only a current, healthy Skill with matching expected skill and preview revisions.
- Write a self-contained directory package containing the canonical SKILL.md under an app-owned package root using the same bounded/no-link/atomic safeguards as create/import.
- Return only the existing metadata artifact contract: no absolute path, download URL, network action, or package execution capability. The package format must distinguish real local artifacts from Mock simulated artifacts.
- Prove a package can be re-read and, after its original catalog collision is removed, re-imported through the existing import flow.

### R4. Delete safely and consistently

- Check expected catalog and Skill revisions, protected source/state, and real catalog dependency references before deletion.
- Move the target out of the scanned catalog before reconciling the membership deletion, then clean up staged removal output. If the database transition fails, restore the original directory where possible and surface a stable classified error.
- Preserve generated package artifacts so a deleted Skill can be restored by import; do not claim support for real Stage Workflow bindings until that service has a real shared store.

### R5. End-to-end route, capabilities, UI, and rollout

- Add four thin Rust commands and register them in generate_handler!.
- Add explicit camelCase wire DTOs, unknown-to-domain mappers, closed request projections, and redacted transport errors.
- Implement all four TauriSkillLibraryService methods. Capability reporting must advertise only real filesystem authoring, validation, and package behavior; Mock capability values and Mock semantics stay unchanged.
- Keep the existing skillLibrary feature key, desktop Tauri selection, browser fallback, and per-feature Mock rollback. Update UI copy so real artifacts are not described as simulated and simulated Mock artifacts are not described as persisted.

### R6. Recovery, documentation, and verification

- Prove config v1 fixture upgrade through the new latest schema and preserve existing Skill state.
- Update BACKEND_ROADMAP.md, backend guidance if the new persistence/atomicity pattern is reusable, and Trellis task evidence.
- Run focused Rust and TypeScript tests during development, then the full repository gates, contract/roadmap verifiers, Trellis validation, and git diff --check.

## Acceptance Criteria

- [ ] All four methods are reachable end-to-end in desktop/Tauri composition, with the browser and per-feature routes retaining Mock fallback.
- [ ] Create publishes only a valid, canonical SKILL.md; stale revisions, capacity, duplicate ID/name, invalid authored fields, links, and write failures leave no catalog member or partial published Skill.
- [ ] Validation persists a safe result across reload, bumps only the target revision, updates health/enablement consistently, and clears stale validation state after content changes.
- [ ] Packaging creates a bounded real local artifact without exposing its path or enabling package execution/network access; a package is re-previewable and re-importable through the existing local import behavior after collision removal.
- [ ] Delete rejects stale/protected/dependency-referenced targets and preserves consistency between filesystem and config state under failure compensation.
- [ ] Rust command/store tests, TypeScript mapper/transport tests, composition tests, UI capability-copy tests, and migration recovery tests cover success and denial paths.
- [ ] BACKEND_ROADMAP.md records Task 2.3.3 as completed only after every contract method, route, mapper, composition, and fallback test is present.

## Out Of Scope

- StageWorkflow persistence, cross-source Mock synchronization, or a new workflow execution service.
- User-selected export/download locations, archive/zip formats, package execution, network publishing, ClawHub, and package-history UI.
- New Tauri plugins, permissions, direct filesystem plugins, process execution, or network access.
- Any change to the existing Mock behavior beyond shared domain validation needed to keep the transport contract coherent.
