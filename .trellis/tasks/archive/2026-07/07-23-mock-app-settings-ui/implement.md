# S01 Execution Plan

## Ordered checklist

1. Complete task metadata and review the S01 PRD/design against the approved
   roadmap and F05/F06 boundaries.
2. Run task.py start on feat/mock-app-settings-ui, then refresh the frontend
   specs with trellis-before-dev.
3. Add application settings/update domain contracts, presentation helpers,
   fixtures, and focused domain tests.
4. Add the shared MockAppSettingsStore, settings/update service ports and Mock
   services, deterministic transaction/error tests, and composition wiring.
5. Add AppSettingsController and useAppSettingsState with independent epochs,
   safe retry descriptors, service replacement reset, and focused tests.
6. Add AppSettingsView, the app Settings tab, theme DOM effect, bounded
   responsive styling, and component/AppShell integration tests.
7. Run the focused S01 suite and repair failures before broad gates.
8. Run hardcoding, both TypeScript checks, full Vitest, production build,
   Mock-backed Tauri debug no-bundle, task validation, and git diff --check.
9. Run fresh Chrome checks at 1440x900 and 1024x768; record current-worktree
   screenshots/geometry and run trellis-check.
10. Update the frontend spec/continuation and journal, squash to one feature
    commit with Task-Id: S01, fast-forward merge to master, run post-merge
    regression, archive the task, and leave S02 as the next roadmap child.

## Validation commands

~~~bash
pnpm vitest run src/domain/appSettings.test.ts src/mocks/MockAppSettingsStore.test.ts src/services/MockAppSettingsService.test.ts src/services/MockAppUpdateService.test.ts src/features/app-settings/AppSettingsController.test.ts src/features/app-settings/useAppSettingsState.test.tsx src/features/app-settings/AppSettingsView.test.tsx src/features/settings/SettingsSectionTabs.test.tsx src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm exec tsc --noEmit --pretty false
pnpm exec tsc -p tsconfig.node.json --noEmit --pretty false
pnpm exec tsc -p tsconfig.tauri.json --noEmit --pretty false
pnpm vitest run
pnpm build
pnpm tauri build --debug --no-bundle
python ./.trellis/scripts/task.py validate .trellis/tasks/07-23-mock-app-settings-ui
git diff --check
~~~

## Risk and rollback points

- src/mocks/MockAppSettingsStore.ts: shared revision/update invariants;
- src/app/AppShell.tsx: tab cancellation and theme projection can affect every
  existing Settings section;
- src/styles/globals.css: theme selectors must not introduce root overflow or
  alter the established light baseline;
- no Rust, lockfile, database, or external-service change is expected.

## Start gate

Planning is complete when prd.md, design.md, and this checklist are present,
task metadata has roadmap ID S01, dependencies, branch, and final commit
fields, and task.py start succeeds.
