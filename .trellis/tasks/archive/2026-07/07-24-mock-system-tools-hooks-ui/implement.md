# S02 Execution Plan

## Ordered checklist

1. Complete S02 metadata and review the PRD/design against F03/F06/C06 and the
   approved capability inventory.
2. Run `task.py start` on `feat/mock-system-tools-hooks-ui`, then refresh the
   frontend specs with `trellis-before-dev`.
3. Add system-tool/Hook domain contracts, presentation helpers, fixtures, and
   exhaustive domain tests.
4. Add the shared `MockSystemToolsStore`, two service ports, deterministic Mock
   services, error/privacy tests, and `createAppServices` composition.
5. Add `SystemToolsController` and `useSystemToolsState` with four epochs,
   independent locks, safe retries, cancellation, replacement reset, and tests.
6. Add the `SystemToolsView`, `tools` Settings tab, bounded responsive styling,
   reset confirmation, and AppShell integration tests.
7. Run the focused S02 suite and repair failures before broad gates.
8. Run hardcoding, both TypeScript checks, full Vitest, production build,
   Mock-backed Tauri debug no-bundle, task validation, and `git diff --check`.
9. Run fresh Chrome checks at 1440x900 and 1024x768; record current-worktree
   screenshots/geometry and run `trellis-check`.
10. Update frontend specs/continuation/journal, squash to one feature commit
    with `Task-Id: S02`, fast-forward merge to `master`, run post-merge
    regression, archive the task, and leave I01 as the next roadmap child.

## Validation commands

```bash
pnpm vitest run src/domain/systemTools.test.ts src/mocks/fixtures/systemToolsFixtures.test.ts src/mocks/MockSystemToolsStore.test.ts src/services/MockSystemToolSettingsService.test.ts src/services/MockHookService.test.ts src/features/system-tools/SystemToolsController.test.ts src/features/system-tools/useSystemToolsState.test.tsx src/features/system-tools/SystemToolsView.test.tsx src/features/settings/SettingsSectionTabs.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm exec tsc --noEmit --pretty false
pnpm exec tsc -p tsconfig.node.json --noEmit --pretty false
pnpm exec tsc -p tsconfig.tauri.json --noEmit --pretty false
pnpm vitest run
pnpm build
pnpm tauri build --debug --no-bundle
python ./.trellis/scripts/task.py validate .trellis/tasks/07-24-mock-system-tools-hooks-ui
git diff --check
```

## Risk and rollback points

- `src/mocks/MockSystemToolsStore.ts`: independent revision/permission/Hook
  transaction invariants;
- `src/app/AppShell.tsx`: Settings tab cancellation and service replacement can
  affect every existing section;
- `src/features/settings/SettingsSectionTabs.tsx`: keyboard order and active
  marker must remain stable;
- `src/styles/globals.css`: bounded dark/light settings styling must not change
  the established shell baseline or introduce root overflow;
- no Rust, lockfile, process, filesystem, network, or external-service change is
  expected.

## Start gate

Planning is complete when `prd.md`, `design.md`, and this checklist are present,
task metadata has roadmap ID S02, dependencies, branch, and final commit fields,
and `task.py start` succeeds.
