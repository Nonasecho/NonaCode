# I01 Execution Plan

## Ordered checklist

1. Complete I01 metadata and PRD; confirm `coverage-matrix.md` maps every public
   capability domain against the inventory and 42 merged feature tasks.
2. Run `task.py start` on `test/frontend-mock-surface-acceptance`.
3. Re-run the cross-functional quality suite: hardcoding, both TypeScript
   checks, full Vitest, production build, Mock-backed Tauri debug no-bundle,
   task validation, and `git diff --check`.
4. Run fresh system Chrome at exact 1440x900 and 1024x768 across AppShell
   primary views and every Settings section; record geometry/errors in
   `research/browser-verification.md`.
5. Confirm no business implementation, Rust command, IPC DTO, database schema,
   or dependency was added.
6. Squash to one verification commit with `Task-Id: I01`, fast-forward merge to
   `master`, run post-merge regression, archive I01, and record the
   43/43-complete continuation and journal.

## Validation commands

```bash
pnpm check:hardcoding
pnpm exec tsc --noEmit --pretty false
pnpm exec tsc -p tsconfig.node.json --noEmit --pretty false
pnpm vitest run
pnpm build
pnpm tauri build --debug --no-bundle
python ./.trellis/scripts/task.py validate .trellis/tasks/07-24-frontend-mock-surface-acceptance
git diff --check
```

## Boundary

- No feature, view, settings section, contract, Mock service, or test is
  added beyond the matrix and gate re-runs.
- Defects return to their feature task/branch.
- `T04`, `R01`, `R02` remain user-excluded.
