# Current Skill Authoring Baseline

Date: 2026-07-28

## Evidence

- src/contracts/SkillLibraryService.ts defines the four deferred methods: createSkill, validateSkill, packageSkill, and deleteSkill.
- src/domain/skillAuthoring.ts already freezes the input/result shapes and checks result correspondence. The Mock route uses a body-only authored Markdown input and a simulated package artifact.
- src-tauri/src/services/skill_library/store.rs implements bounded app-owned discovery, enablement, preview, and import. It currently reports authoring, validation, and packaging unavailable and has no persisted manual-validation state.
- src-tauri/src/commands/skill_library.rs and src-tauri/src/lib.rs register only the four completed Skill commands: load, set_enablement, load_preview, and import_skill.
- src/services/TauriSkillLibraryService.ts explicitly locally rejects the four deferred methods; src/app/createAppServices.ts already selects it in desktop mode while browser and a skillLibrary override retain Mock fallback.
- src/features/skills/SkillsLibraryView.tsx currently describes authoring/package results as Mock/session-only even though the same UI must become truthful for the real capability combination.
- src/mocks/MockSkillLibraryStore.ts has separate in-memory StageWorkflow reference inspection. src/trellis task 2.3.1 recorded that this Mock aggregate must not be synchronized to the real Tauri catalog.

## Design Decisions

1. A real create writes a generated strict-frontmatter SKILL.md beneath the existing app-owned root, preserving the authored Markdown as the body and as the immediate create-result preview.
2. Explicit validation needs additive config state because health currently derives only from scanning and would otherwise reset on reload.
3. A package is a local app-owned directory artifact, not a user export: the current artifact contract deliberately exposes metadata only, and adding a path/download API would expand the contract.
4. Delete protects real catalog dependency references. There is no real StageWorkflow persistence to query yet, so this task must not claim that Mock bindings are real Tauri state.
5. No new Tauri plugin, permission, process, network behavior, or RuntimeConfig key is authorized.

## Existing Issue to Recheck During Implementation

The current import store validates expectedCatalogRevision syntactically but does not appear to compare it with reconciled catalog state before publishing. The authoring implementation must audit and fix that shared membership guard if confirmed, with regression coverage.
