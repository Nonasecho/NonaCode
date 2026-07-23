# N02 Execution Plan

## Ordered checklist

1. Update task metadata and planning artifacts; run the PRD convergence review.
2. Start `feat/mock-cron-log-ui` from the current clean `master` and load the
   frontend Trellis specs with `trellis-before-dev`.
3. Add `cronRun` domain contracts, validators, clones, fixtures, and presentation
   labels; switch the N02 capability values.
4. Extend `MockCronTaskStore` with history state, run locks, accepted-run
   transactions, finite-run consumption, retry correspondence, handoff receipt,
   reset generation, and detached reads.
5. Add `CronRunService`, `MockCronRunService`, controller, and composition wiring;
   reuse Conversation Catalog + Chat Composer for handoff and never streaming.
6. Add `CronRunState` and `useCronRunState`; preserve N01 projection/privacy
   boundaries and service replacement cancellation.
7. Extend `CronTaskView` with run controls, bounded history/result/failure/log
   presentation, retry, Prompt handoff, and loading/empty/error/disabled states.
8. Add focused domain/store/service/controller/hook/view/composition tests,
   including runtime event privacy and no shell/network/model calls.
9. Run the focused suite and repair failures before broad gates.
10. Run hardcoding, both TypeScript checks, full Vitest, production build,
    Mock-backed Tauri debug no-bundle, task validation, and `git diff --check`.
11. Run fresh Chrome checks at 1440x900 and 1024x768; record screenshot/geometry
    evidence under `research/` and run `trellis-check`.
12. Commit exactly one feature commit with trailer:
    `feat(frontend): add mock cron logs and handoff` / `Task-Id: N02`.
13. Merge `--ff-only`, run post-merge regression, archive the task, update the
    parent continuation to 40/43 with S01 next, journal, push, and remove the
    feature branch.

## Validation commands

```bash
pnpm vitest run src/domain/cronRun.test.ts src/mocks/MockCronTaskStore.test.ts src/services/MockCronRunService.test.ts src/features/cron/CronRunController.test.ts src/features/cron/useCronRunState.test.tsx src/features/cron/CronTaskView.test.tsx
pnpm check:hardcoding
pnpm exec tsc --noEmit --pretty false
pnpm exec tsc -p tsconfig.tauri.json --noEmit --pretty false
pnpm vitest run
pnpm build
pnpm tauri build --debug --no-bundle
python ./.trellis/scripts/task.py validate .trellis/tasks/07-23-mock-cron-log-ui
git diff --check
```

## Risk and rollback points

- `src/mocks/MockCronTaskStore.ts`: atomic task/history transaction and reset
  generation; revert first if invariants fail.
- `src/app/createAppServices.ts` and `src/app/AppShell.tsx`: shared composition
  and handoff navigation; verify N01 and Chat behavior after each change.
- `src/features/cron/CronTaskView.tsx`: dense responsive UI; use focused browser
  checks before broad cleanup.
- No database, lockfile, Tauri, or external service changes are expected.

## Start gate

Planning is complete only when `prd.md`, `design.md`, and this checklist are
reviewed, task metadata has N02 roadmap fields, and `task.py start` succeeds.
