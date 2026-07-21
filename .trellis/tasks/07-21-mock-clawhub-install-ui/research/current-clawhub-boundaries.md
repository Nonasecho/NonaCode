# Current ClawHub Boundaries

## Authoritative Scope

- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:166`
  assigns K02 search, detail, install, update, and conflict behavior to
  `feat/mock-clawhub-install-ui` after K01.
- `.trellis/tasks/07-17-frontend-mock-contracts/liveagent-capability-inventory.md:87`
  requires search, sorting, detail, install, upgrade, and conflict handling.
- `.trellis/tasks/07-16-skills-clawhub-integration/prd.md:34` records the approved
  version-aware slug install and `fail | backup | overwrite` policies; line 36
  requires explicit overwrite consent.
- `.trellis/spec/frontend/skill-library-contract.md:11` reserves all ClawHub
  workflows for K02 while K03 retains authoring, validation, packaging, deletion,
  and Stage binding.

## Current Product Boundary

- `src/app/AppShell.tsx:444` mounts K01 state at application scope and line 3573
  renders the single Skills library view. K02 therefore needs a local
  Library/ClawHub workspace wrapper without changing the Sidebar AppView.
- `src/mocks/MockSkillLibraryStore.ts:51` owns the canonical session Skill
  snapshot. Its import membership lock begins at line 162, while per-Skill
  enablement begins at line 96. K02 must share and generalize these locks rather
  than creating a second installed catalog.
- `src/mocks/fixtures/skillLibraryFixtures.ts:47` owns all initial K01 Skills and
  previews. A K02 update fixture requires one initial `clawhub` source item;
  conflicts derive from same-name non-ClawHub items.
- `src/features/mcp/McpWorkspaceView.tsx:8` provides the established accessible
  two-panel AppView pattern. K02 may follow the tab behavior while retaining an
  original Skills-specific layout and domain model.

## Planning Decisions

- ClawHub browse/detail state is fixture-owned and detached; installation state
  is derived from the current K01 snapshot on every read.
- New install changes library membership once. Update and conflict replacement
  preserve stable Skill ID and change only its revision.
- `backup` records a simulated, path-free resolution only. No backup archive,
  filesystem path, package, or network claim is permitted.
- K02 emits a library mutation version so an active K01 panel reloads after a
  mutation that completes while ClawHub is no longer visible.
