# Implement: Mock Workspace Editor and Previews

## Branch and Dependencies

- Branch: `feat/mock-workspace-editor-ui`
- Base: clean `master` containing W02 commit `57a067a`
- Roadmap ID: W03
- Dependency: W02 is ff-only merged and archived.
- Final feature commit:

  ```text
  feat(frontend): add mock workspace editor and previews

  Task-Id: W03
  ```

- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define workspace-document DTOs, classification/validation/clone/UTF-8 helpers, save inputs/results, and typed Mock-only capability.
- [x] Add fixture-owned Markdown/text/code/image/unsupported documents aligned to W02 node IDs and the bundled Mock bitmap.
- [x] Extract the strict Markdown/Mermaid renderer into a shared frontend owner while preserving the Chat wrapper and tests.
- [x] Introduce `MockWorkspaceFileStore` as the shared canonical tree/document owner and refactor `MockFileTreeService` without changing W02 behavior.
- [x] Implement `WorkspaceDocumentService` and `MockWorkspaceDocumentService` load/save/reset with deterministic runtime keys, detached results, revision checks, and atomic tree metadata updates.
- [x] Add domain/store/service tests for classification, fixture integrity, create/rename/delete/save/reset, unsupported/image rejection, stale revisions, errors, detachment, and instance isolation.
- [x] Implement `WorkspaceDocumentController` active selected-node scope, independent load/save epochs, stale success/failure handling, and output validation.
- [x] Add controller tests for file/workspace switches, replaced operations, invalid identity/kind/revision/tree, and atomic save output.
- [x] Compose one shared Mock workspace file store plus tree/document services for browser and Tauri runtime.
- [x] Refactor the Files details pane into focused metadata/document components without changing W02 navigation/tree/forms behavior.
- [x] Implement text, Markdown edit/preview, code editor/line numbers, image preview, empty/unsupported, loading/error/retry, dirty/save/revert, and keyboard-save states.
- [x] Compose AppShell selected document, load/save state, stable-node draft map, immediate stale clearing, and create/rename/delete/refresh synchronization.
- [x] Add component/AppShell tests for all document kinds, safe Markdown, draft restoration, failed save retention, tree metadata updates, races, busy locks, and workbench regression.
- [x] Add `.trellis/spec/frontend/workspace-document-contract.md` and synchronize file-tree/index/state/component/type/directory contracts.
- [x] Run focused document/file/Chat/AppShell tests and hardcoding guard; remove all new/stale findings.
- [x] Run full Vitest, build, diff check, task validation, browser visual captures/measurements, and Mock-backed Tauri debug build; fix every failure.
- [x] Review final diff for W03-only scope and confirm no Monaco/CodeMirror, autosave, image editing, Git, Dock, upload, remote filesystem, or real Tauri file command entered the branch.

## Risk and Rollback Points

- Refactoring W02 state into a shared store can regress file-tree ordering, revision, and race behavior. Keep the existing W02 service/controller tests green before adding editor UI.
- Tree and document revisions are separate. Save must validate document base revision and return one atomically updated tree snapshot; do not overload one revision as the other.
- Stable node ID is the only draft/content identity that survives rename. Path-keyed drafts will orphan or collide after rename.
- Shared Markdown extraction can regress Chat security or Mermaid behavior. Move the implementation once and keep Chat tests pointed at the compatibility wrapper.
- AppShell is already large. Keep editor rendering/keyboard behavior in `src/features/files/` and add only orchestration state/callbacks to the shell.
- Do not add a heavyweight editor dependency or Tauri placeholder command. The accessible Mock editor is intentionally bounded.

## Test Gate

```powershell
pnpm vitest run src/domain/workspaceDocument.test.ts src/mocks/MockWorkspaceFileStore.test.ts src/services/MockFileTreeService.test.ts src/services/MockWorkspaceDocumentService.test.ts src/features/files src/features/chat/ChatMessageContent.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-19-mock-workspace-editor-ui
pnpm tauri build --debug --no-bundle
```

Visual checks: 1440x900 and 1024x768 for Markdown edit/preview, long code editor, image preview, empty/unsupported file, dirty/save/error states, and W02 create/rename/delete controls. Assert root overflow `0`, local editor/tree/details scrolling, and absence of Chat composer/Pipeline sidebar in Files view.

## Verification Evidence

- Focused W03 gate: 11 files / 112 tests passed.
- Full Vitest gate: 59 files / 387 tests passed.
- Hardcoding guard: 4 existing baseline findings, 0 new, 0 stale.
- `pnpm build`, `git diff --check`, task validation, and unchanged `package.json` / `pnpm-lock.yaml` / `src-tauri` diff passed.
- Real Chrome at 1440x900 and 1024x768 reported root/body overflow `0`, no Chat textarea, and no Pipeline sidebar in Files.
- Both sizes rendered KaTeX, Mermaid SVG, and the bundled 1440x900 image. Dirty/edit, empty, and unsupported states remained bounded and accessible.
- At 1024x768 the Windows tree scrolled locally (`495px` content in a `290px` pane) and the long code editor scrolled locally (`1602px` content in a `289px` editor).
- Mock-backed `pnpm tauri build --debug --no-bundle` succeeded at `src-tauri/target/debug/nonacode.exe`.

## Commit and Merge Plan

1. Keep all W03 implementation, tests, required shared-renderer refactor, and frontend spec updates on `feat/mock-workspace-editor-ui`.
2. After final gates, leave exactly one feature commit relative to `master` with the roadmap message and `Task-Id: W03` trailer.
3. Use `git merge --ff-only feat/mock-workspace-editor-ui` from clean `master`.
4. Run master regression, archive W03 in a separate task bookkeeping commit, record the journal separately, and delete the local feature branch.
