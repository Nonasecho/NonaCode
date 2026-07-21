# Implementation Plan: Mock Skills Library Management

## Delivery Context

- Roadmap ID: K01
- Branch: `feat/mock-skills-library-ui`
- Base: `master@f22f896`
- Dependencies: F03 typed capability catalogs and F06 App Shell are complete
- Final feature commit:

  ```text
  feat(frontend): add mock skills library management

  Task-Id: K01
  ```

## Ordered Implementation

- [x] Converge PRD/design/implementation/research artifacts, validate the task,
  and activate K01 through `task.py start` using the current goal session.
- [x] Load `trellis-before-dev`, frontend specs, hardcoding/reuse guidance, and
  the K01 task artifacts before product edits.
- [x] Add `src/domain/skillLibrary.ts` and tests for bounds, capability/status/
  source unions, snapshot/preview/result validation, revisions, action/result
  correspondence, safe retry projection, detached clones, and labels.
- [x] Add original Skill library fixtures and tests for stable unique identity/
  order, all source/enablement/health cases, long/missing previews, import
  candidates, immutable construction, and path-free canonical data.
- [x] Add `MockSkillLibraryStore` and tests for catalog/per-Skill revisions,
  enablement legality and concurrency, import serialization/duplicates, preview
  ownership, reset generation, rollback, detachment, and instance isolation.
- [x] Add `SkillLibraryService` plus `MockSkillLibraryService` and tests for one
  operation-name-only event per well-formed call, no event for malformed input,
  runtime IDs/timestamps/delay/error, path-free results/errors/events, generation
  protection, and independent target operations.
- [x] Add `SkillLibraryController`, `useSkillLibraryState`, and tests for load/
  import/per-Skill/preview epochs, output correspondence, retained data, filters,
  safe retries, import cancel/privacy, selection, navigation, reset, and service
  replacement.
- [x] Add `SkillsLibraryView` and tests for responsive master/detail behavior,
  loading/empty/no-match/error/retry, filters, selection, stored status,
  always-on/invalid policies, enable/disable states, preview states, import
  states, keyboard/focus/live semantics, and long-content containment.
- [x] Compose the Skill store/service in `createAppServices`; mount its hook at
  AppShell scope, replace only the Skills placeholder, and extend composition/
  AppShell tests for Mock/Tauri/mixed injection, expanded/collapsed navigation,
  state restoration, service replacement, and unrelated-feature isolation.
- [x] Add `.trellis/spec/frontend/skill-library-contract.md`; update the frontend
  index and only directly affected general frontend specs.
- [x] Run focused tests and hardcoding/type/build gates, load `trellis-check`, fix
  every verified finding, and repeat until the full-scope review is green.
- [x] Run browser checks at 1440x900 and 1024x768 plus the Mock-backed Tauri
  debug build; persist state and overflow/overlap evidence under `research/`.
- [ ] Produce exactly one K01 feature commit, ff-only merge it to `master`, run
  post-merge regression, archive with the feature hash, update continuation to
  33/43 and 10 remaining, record the journal separately, push, and remove the
  local feature branch.

## Expected Files

```text
src/domain/skillLibrary.ts
src/domain/skillLibrary.test.ts
src/contracts/SkillLibraryService.ts
src/mocks/fixtures/skillLibraryFixtures.ts
src/mocks/fixtures/skillLibraryFixtures.test.ts
src/mocks/MockSkillLibraryStore.ts
src/mocks/MockSkillLibraryStore.test.ts
src/services/MockSkillLibraryService.ts
src/services/MockSkillLibraryService.test.ts
src/features/skills/SkillLibraryController.ts
src/features/skills/SkillLibraryController.test.ts
src/features/skills/useSkillLibraryState.ts
src/features/skills/useSkillLibraryState.test.tsx
src/features/skills/SkillsLibraryView.tsx
src/features/skills/SkillsLibraryView.test.tsx
src/shared/skillLibraryState.ts
src/app/createAppServices.ts
src/app/createAppServices.test.ts
src/app/AppShell.tsx
src/app/AppShell.test.tsx
vitest.config.ts
.trellis/spec/frontend/skill-library-contract.md
.trellis/spec/frontend/index.md
.trellis/spec/frontend/directory-structure.md
.trellis/spec/frontend/quality-guidelines.md
.trellis/tasks/07-21-mock-skills-library-ui/research/verification.md
.trellis/tasks/07-21-mock-skills-library-ui/research/browser-verification.json
.trellis/tasks/07-21-mock-skills-library-ui/research/skills-library-1440x900.png
.trellis/tasks/07-21-mock-skills-library-ui/research/skills-library-1024x768.png
```

Additional general frontend spec files may change only when executable guidance
is directly affected.

## Focused Test Gate

```powershell
pnpm test --run src/domain/skillLibrary.test.ts src/mocks/fixtures/skillLibraryFixtures.test.ts src/mocks/MockSkillLibraryStore.test.ts src/services/MockSkillLibraryService.test.ts src/features/skills/SkillLibraryController.test.ts src/features/skills/useSkillLibraryState.test.tsx src/features/skills/SkillsLibraryView.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx
```

## Full Gates

```powershell
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-21-mock-skills-library-ui
pnpm tauri build --debug --no-bundle
```

## Browser Verification Matrix

At both 1440x900 and 1024x768:

1. Open Skills from expanded and collapsed Sidebar navigation; leave and return
   while preserving accepted library state.
2. Exercise loading, refresh, retained-data failure/retry, valid empty library,
   no-match search, every source/enablement/health filter, and long content.
3. Select each fixture status; enable/disable eligible Skills and confirm
   always-on/invalid policies, pending, failure, safe retry, and independent
   operations on different Skills.
4. Load long, missing, and failing previews; change selection during a delayed
   preview and confirm stale suppression.
5. Cancel directory selection, import a fixture candidate, inject import
   failure/retry, reject a duplicate, navigate during accepted import, and verify
   no selected local path appears after success or in feedback/errors.
6. Verify keyboard reachability, visible focus, live feedback, locally contained
   scrolling/wrapping, zero root horizontal overflow, and zero Header/Sidebar
   overlap.

## Risk and Rollback Points

- `AppShell` is a shared integration point. Keep feature state in the dedicated
  hook and alter only service composition, hook mounting, and Skills rendering.
- K01 must not grow into K02/K03. Stored health is read-only; there are no
  ClawHub, authoring, validation, package, delete, or Stage-binding controls.
- Import paths are transient and potentially sensitive. Never store or echo them
  in canonical state, runtime events, errors, notifications, DOM after success,
  fixtures, task evidence, or journal entries.
- Catalog and per-Skill revisions have distinct ownership. Import changes only
  catalog membership; enablement changes only the target Skill revision.
- The rollback unit is the one K01 feature commit; no filesystem, package,
  network, database, IPC, or durable cleanup exists.
