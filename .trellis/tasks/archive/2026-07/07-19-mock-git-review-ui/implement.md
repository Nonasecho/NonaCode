# Implement: Mock Git Status and Review Surfaces

## Branch and Dependencies

- Branch: `feat/mock-git-review-ui`
- Base: latest clean `master` containing W01, W02, and W03 (`2856593` plus W03 bookkeeping commits)
- Roadmap ID: W04
- Dependencies: W01 and W02 are ff-only merged and archived; W03 is also merged and provides saved document content for dynamic working-tree comparison.
- Final feature commit:

  ```text
  feat(frontend): add mock git status and review surfaces

  Task-Id: W04
  ```

- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define workspace-Git repository, branch, change, commit, diff-line/hunk, review-state, input/result, clone, validation, comparison, and presentation contracts.
- [x] Define replaceable `ScmService` and `GitReviewService` interfaces with explicit Mock-only capabilities.
- [x] Add fixture-owned default/POSIX/Windows/no-repository Git baselines, index states, branches, histories, commit diffs, binary/conflict cases, and stable W02 node/path alignment.
- [x] Add read-only current tree/document enumeration to `MockWorkspaceFileStore` without changing W02/W03 mutation behavior.
- [x] Implement `MockGitRepositoryStore` HEAD/index/current comparison, dynamic create/rename/delete/save projection, deterministic text diff generation, binary fallback, history lookup, reviewed state, reset, detachment, and instance isolation.
- [x] Implement `MockScmService` and `MockGitReviewService` with shared store/runtime operation keys, delays, errors, and capabilities.
- [x] Implement `WorkspaceGitController` active workspace/branch/target/change scope, independent repository/history/diff/review epochs, stale suppression, and complete output validation.
- [x] Compose one shared workspace file store plus one shared Git store for browser and Tauri runtime services.
- [x] Add the first-class Git navigation entry and AppShell state/load/refresh/selection/review orchestration without changing Files, Chat, Pipeline, or W03 draft ownership.
- [x] Implement `WorkspaceGitView` and focused status/history/diff components with Changes/History tabs, branch inspection, grouped changes, commit selection, unified diff, binary/conflict/empty/error states, viewed progress, and local overflow.
- [x] Add domain/store/service/controller/component/AppShell tests for every PRD acceptance path, including W02/W03 mutation-to-status integration and unsaved-draft exclusion.
- [x] Add `.trellis/spec/frontend/workspace-git-review-contract.md` and synchronize frontend index, component, state, type, directory, file-tree, and workspace-document contracts.
- [x] Run focused Git/file/document/AppShell tests and the hardcoding guard; remove every new/stale finding.
- [x] Run full Vitest, build, diff check, task validation, 1440x900/1024x768 browser visual captures/measurements, and Mock-backed Tauri debug build; fix every failure.
- [x] Review final diff for W04-only scope and confirm no real Git/Tauri/filesystem command, package dependency, checkout/stage/commit/push/pull mutation, Dock, Pipeline apply, or review collaboration entered the branch.

## Risk and Rollback Points

- Comparing HEAD/index fixtures with a mutable shared workspace can misclassify rename/delete/untracked states. Key tracked identity by node ID, keep historical path separately, and lock behavior with store tests before UI work.
- A file can have both staged and unstaged changes. Change IDs must include area/target so selection and viewed state do not collide.
- Text diff generation can become quadratic or widen the UI. Bound fixture/input sizes, keep the algorithm deterministic, test long lines, and return binary/unsupported states explicitly.
- AppShell already coordinates many independent scopes. Keep Git controller epochs and view rendering in `src/features/git/`; add only orchestration state/callbacks to the shell.
- Branch selection must never masquerade as checkout. UI copy, service names, and tests must preserve the read-only inspection contract.
- Shared store changes can regress W02/W03. Keep their focused tests green after every store change and before Git UI composition.

## Test Gate

```powershell
pnpm vitest run src/domain/workspaceGit.test.ts src/mocks/MockGitRepositoryStore.test.ts src/services/MockScmService.test.ts src/services/MockGitReviewService.test.ts src/features/git src/mocks/MockWorkspaceFileStore.test.ts src/services/MockFileTreeService.test.ts src/services/MockWorkspaceDocumentService.test.ts src/features/files src/app/createAppServices.test.ts src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-19-mock-git-review-ui
pnpm tauri build --debug --no-bundle
```

Visual checks: 1440x900 and 1024x768 for changed/clean/no-repository workspaces, Changes/History, staged plus unstaged same-file entries, rename/delete/binary/conflict diffs, long Windows paths/lines, loading/error/retry, and viewed progress. Assert root/body overflow `0`, local list/diff scrolling, and absence of Chat composer/Pipeline sidebar in Git view.

## Commit and Merge Plan

1. Keep W04 implementation, tests, task artifacts, and required frontend spec updates on `feat/mock-git-review-ui`.
2. After final gates, leave exactly one feature commit relative to `master` with the roadmap message and `Task-Id: W04` trailer.
3. Use `git merge --ff-only feat/mock-git-review-ui` from clean `master`.
4. Run master regression, archive W04 in a separate task bookkeeping commit, record the journal separately, and delete the local feature branch.
