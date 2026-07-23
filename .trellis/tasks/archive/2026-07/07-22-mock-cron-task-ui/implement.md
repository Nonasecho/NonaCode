# Implementation Plan: Mock Cron Task Management

## Delivery Context

- Roadmap ID: N01
- Branch: `feat/mock-cron-task-ui`
- Base: latest `master` containing Y03 and its continuation/archive commits
- Dependencies: F02 and F06 are complete
- Final feature commit: `feat(frontend): add mock cron task management`
- Dispatch mode: Codex inline; main session implements and verifies
- N02 boundary: no execution/log/result/failure/handoff implementation

## Ordered Implementation

1. Validate planning artifacts and activate the Trellis task on the N01 branch.
2. Add the Cron parser dependency only after a focused browser/TypeScript API
   spike confirms paused validation and deterministic next-occurrence behavior.
3. Implement Cron domain and presentation contracts with validators, clone
   helpers, schedule wrapper, action union, capabilities, inputs, and tests.
4. Implement deterministic fixtures and `MockCronTaskStore` with catalog/task
   revisions, per-target locks, reset generation, transactions, and tests.
5. Add `CronTaskService`, `MockCronTaskService`, operation-only runtime behavior,
   rollback/late-result tests, and detached boundary validation.
6. Add `CronTaskController`, shared feature state shape, and
   `useCronTaskState`; test load/retained/retry/confirm/replacement/race behavior.
7. Add `CronTaskView` with bounded list/detail/editor, all three action forms,
   CRUD, enable/disable, remaining-run states, feedback, accessibility, and tests.
8. Add Cron to the Settings catalog/rendering and wire `cronTasks` through
   `createAppServices` and AppShell; extend composition and integration tests.
9. Run focused tests and hardcoding/type checks. Fix all findings before the
   full-scope Trellis quality check.
10. Run full tests/build/Tauri/task/diff gates, then fresh Chrome workflows at
    1440x900 and 1024x768. Persist quality, browser, geometry, screenshot, and
    application-error evidence under `research/`.
11. Run the required spec review, add a durable Cron contract if warranted,
    mark acceptance criteria only from evidence, and prepare one feature commit.
12. Fast-forward merge to `master`, rerun post-merge regression, archive the
    child, update the 43-task continuation count, and record the journal in
    separate bookkeeping commits.

## Expected Files

New production/test files are expected under:

- `src/domain/cronTask.ts`
- `src/domain/cronTask.test.ts`
- `src/domain/cronTaskForm.ts`
- `src/domain/cronTaskForm.test.ts`
- `src/domain/cronTaskPresentation.ts`
- `src/domain/cronTaskPresentation.test.ts`
- `src/contracts/CronTaskService.ts`
- `src/mocks/fixtures/cronTaskFixtures.ts`
- `src/mocks/fixtures/cronTaskFixtures.test.ts`
- `src/mocks/MockCronTaskStore.ts`
- `src/mocks/MockCronTaskStore.test.ts`
- `src/services/MockCronTaskService.ts`
- `src/services/MockCronTaskService.test.ts`
- `src/shared/cronTaskState.ts`
- `src/features/cron/CronTaskController.ts`
- `src/features/cron/CronTaskController.test.ts`
- `src/features/cron/useCronTaskState.ts`
- `src/features/cron/useCronTaskState.test.tsx`
- `src/features/cron/CronTaskView.tsx`
- `src/features/cron/CronTaskView.test.tsx`

Existing files likely changed:

- `package.json`, `pnpm-lock.yaml`
- `src/domain/settingsNavigation.ts` and tests
- `src/features/settings/SettingsSectionTabs.tsx` and tests
- `src/app/createAppServices.ts` and tests
- `src/app/AppShell.tsx` and tests
- relevant `.trellis/spec/frontend/**` files during Phase 3.3
- this task's artifacts and parent/continuation metadata

The exact file list follows existing ownership after direct pre-edit reading. Do
not create a generic scheduler framework or refactor unrelated features.

## Focused Test Gate

```bash
pnpm test --run --reporter=dot \
  src/domain/cronTask.test.ts \
  src/domain/cronTaskForm.test.ts \
  src/domain/cronTaskPresentation.test.ts \
  src/mocks/fixtures/cronTaskFixtures.test.ts \
  src/mocks/MockCronTaskStore.test.ts \
  src/services/MockCronTaskService.test.ts \
  src/features/cron/CronTaskController.test.ts \
  src/features/cron/useCronTaskState.test.tsx \
  src/features/cron/CronTaskView.test.tsx \
  src/domain/settingsNavigation.test.ts \
  src/features/settings/SettingsSectionTabs.test.tsx \
  src/app/createAppServices.test.ts \
  src/app/AppShell.test.tsx
```

## Full Gates

```bash
pnpm check:hardcoding
pnpm exec tsc --noEmit --pretty false
pnpm exec tsc -p tsconfig.node.json --noEmit --pretty false
pnpm test --run --reporter=dot
pnpm build
pnpm tauri build --debug --no-bundle
python ./.trellis/scripts/task.py validate 07-22-mock-cron-task-ui
git diff --check
```

Run the repository-wide suite with the existing two-worker ceiling. If a broad
run exposes a known timing flake, record the exact failure, rerun the focused
test, and still obtain one stable full run before acceptance.

## Browser Verification Matrix

At both exact 1440x900 and 1024x768 viewports, verify from a fresh dev-server
state:

- Settings -> Cron navigation and active-section semantics;
- initial seeded list/detail state;
- create bash, HTTP, and prompt drafts with valid expressions;
- validation failures preserve authored drafts;
- edit kind-specific data and finite/unlimited remaining runs;
- enable, disable, exhausted-state rejection, retry, and confirmed/cancelled
  delete;
- temporary navigation away/back and service-reset behavior where externally
  exercisable;
- keyboard focus/order and named icon controls;
- zero root horizontal overflow, visible-control overlap, unnamed controls,
  overflowing visible buttons, and Header/Sidebar/content overlap;
- zero console errors, page errors, failed application requests, or HTTP errors.

Store screenshots plus machine-readable geometry/error evidence under
`research/`. Do not use N02 logs/results/handoff as N01 evidence.

## Risk And Rollback Points

- Cron parser: keep third-party use isolated; remove dependency and wrapper
  together if browser/type/build compatibility fails.
- Revision model: store tests must pass before wiring UI mutations; do not patch
  stale behavior in the hook.
- Private authored content: any event/error/notification leakage blocks the task.
- Settings integration: keep existing default/sections stable and avoid Tool Dock
  or Sidebar expansion.
- Late results: reset/service replacement tests must pass before acceptance.
- Responsive UI: keep all list/detail/form scroll ownership local; do not fix
  overflow with global page scrolling.
- Roll back the coherent Cron feature surface rather than altering unrelated
  service or Settings contracts to accommodate failures.
