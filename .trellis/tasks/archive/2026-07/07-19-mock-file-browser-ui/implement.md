# Implement: Mock Workspace File Browser

## Branch and Dependencies

- Branch: `feat/mock-file-browser-ui`
- Base: latest clean `master` containing W01 and A02
- Roadmap ID: W02
- Dependency: W01 is ff-only merged.
- Unlocks: W03 and W04. T04 was retired by the 2026-07-20 user scope revision and is not executable.
- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define file-tree domain DTOs, clone/validation helpers, Windows/POSIX path operations, mutation inputs/results, and typed Mock-only capability.
- [x] Add fixture-owned nested, empty, POSIX, and Windows workspace trees with deterministic metadata needed by W03/W04 follow-ups.
- [x] Implement `FileTreeService` and `MockFileTreeService` load/refresh/create/rename/delete/reset behavior with detached snapshots and shared `ScenarioRuntime`.
- [x] Add domain/service tests for traversal/collision/root/recursive mutation/revision/detachment/error/reset/instance isolation.
- [x] Implement `FileTreeController` read/mutation epochs, active-workspace guard, output validation, stale success/failure handling, and next-selection validation.
- [x] Add controller tests for workspace switches, replaced reads/mutations, invalid scope/tree, and deterministic selection.
- [x] Compose one Mock file-tree service in `AppServices` for browser and Tauri runtime without adding nonexistent commands or runtime feature flags.
- [x] Add `files` navigation to expanded/collapsed sidebars and render `WorkspaceFilesView` instead of Chat/composer/right Pipeline sidebar.
- [x] Implement accessible recursive tree expansion/selection, refresh/error/retry/empty states, metadata placeholder, create file/folder, rename, and confirmed recursive delete.
- [x] Compose AppShell file snapshot/selection/loading/mutation state with immediate workspace clearing and stale result isolation.
- [x] Add component/AppShell tests for navigation, operations, confirmation cancel, busy locks, workspace scope, workbench return, and long paths.
- [x] Add `.trellis/spec/frontend/file-tree-contract.md` and synchronize frontend index, state, component, type, and directory contracts.
- [x] Run focused file/workspace/AppShell tests and hardcoding guard; remove all new/stale findings.
- [x] Run full Vitest, build, diff check, task validation, visual captures, and Mock-backed Tauri debug build; fix every failure.
- [x] Review final diff for W02-only scope and confirm no content preview/editor, Git, Dock, upload, move/copy, or real filesystem code entered the branch.

## Risk and Rollback Points

- Recursive path rewrites can corrupt descendants. Keep mutation logic in the service/domain owner and assert every returned tree with the same validator used by the controller.
- Windows path comparison is case-insensitive while POSIX is case-sensitive. Do not reuse host-platform assumptions or Node `path` in browser code.
- AppShell is already large; keep recursive rendering/forms inside `src/features/files/` and add only orchestration state/callbacks to the shell.
- Do not overload `WorkspaceService` with file operations. W01 chooses roots; W02 owns tree content.
- Do not add placeholder Tauri invokes. Desktop uses explicit Mock capability until a real adapter task exists.
- Rollback is the single W02 feature commit; no persisted data or backend rollback is required.

## Test Gate

```powershell
pnpm vitest run src/domain/fileTree.test.ts src/services/MockFileTreeService.test.ts src/features/files src/app/createAppServices.test.ts src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-19-mock-file-browser-ui
pnpm tauri build --debug --no-bundle
```

Visual checks: 1440x900 and 1024x768 for nested/default tree, long Windows path, empty workspace, create/rename form, selected metadata, and error state. Assert root overflow `0`, local tree/details scrolling, and absence of Chat composer/Pipeline sidebar in files view.

## Verification Result

- Focused file/service/controller/component/AppShell gate: 6 files, 76 tests passed.
- Full Vitest gate: 54 files, 344 tests passed.
- Hardcoding guard: 4 existing baseline findings, 0 new, 0 stale.
- `pnpm build`, `git diff --check`, and Trellis task validation passed.
- Browser measurements at 1440x900 and 1024x768 reported root overflow `0`, no Chat composer or Pipeline sidebar, bounded tree/details panes, and local Windows-tree scrolling (`495px` scroll width inside a `290px` pane at 1024px).
- Nested default selection, long Windows path, empty available workspace, and create-folder form were visually inspected at desktop sizes.
- `pnpm tauri build --debug --no-bundle` produced `src-tauri/target/debug/nonacode.exe`; no Rust command, schema, or filesystem adapter was added.
- Post-merge `master` regression repeated 54 files / 344 tests, hardcoding, and the production build successfully.

## Commit and Merge Plan

1. Keep all W02 implementation, tests, and required frontend spec updates on `feat/mock-file-browser-ui`.
2. After the final gate, leave exactly one feature commit relative to `master`:

   ```text
   feat(frontend): add mock workspace file browser

   Task-Id: W02
   ```

3. Use `git merge --ff-only feat/mock-file-browser-ui` from clean `master`.
4. Run master regression, archive the child in a separate task bookkeeping commit, record the journal separately, and delete the local branch.
