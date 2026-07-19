# Design: Mock Git Status and Review Surfaces

## Boundaries

```text
Git repository fixtures (HEAD/index/branches/history)
                         +
             MockWorkspaceFileStore
             (current tree + saved content)
                         |
                         v
              MockGitRepositoryStore
                 |                |
                 v                v
          MockScmService   MockGitReviewService
                 \                /
                  WorkspaceGitController
                           |
                        AppShell
                           |
                    WorkspaceGitView
             branch/status/history | diff/review
```

- `src/domain/workspaceGit.ts` owns repository, branch, change, commit, diff, review, clone, validation, comparison, and presentation contracts.
- `src/contracts/ScmService.ts` owns workspace/branch repository and history reads. `src/contracts/GitReviewService.ts` owns diff reads and viewed-state mutation.
- `src/mocks/fixtures/gitRepositoryFixtures.ts` owns repository metadata, HEAD/index baselines, branch history, commit changes, binary/conflict metadata, and no-repository scenarios.
- `MockGitRepositoryStore` receives the shared `MockWorkspaceFileStore`, projects the saved working tree, compares it with HEAD/index fixtures, generates detached status/diffs, and owns session-only viewed state.
- `MockScmService` and `MockGitReviewService` add `ScenarioRuntime` events/delays/errors around the shared Git store. Browser and Tauri composition inject the same workspace file store into tree, document, and Git services.
- `WorkspaceGitController` validates active workspace/branch/target identity and suppresses obsolete repository/history, diff, and review completions with independent epochs.
- `AppShell` owns visible Git state and selection. `WorkspaceGitView` owns only Changes/History tab state and focused presentational interaction.

## Domain and Service Shape

```text
ScmWorkspaceSnapshot {
  workspacePath
  repository: ready | clean | no-repository
  currentBranch
  inspectedBranch
  branches[]
  headCommit
  changes[]
  counts
  generation
}

GitChange {
  id
  nodeId
  area: staged | unstaged | untracked | conflicted
  status: added | modified | deleted | renamed | untracked | conflicted
  oldPath
  path
  binary
  additions
  deletions
}

GitFileDiff {
  workspacePath
  branchName
  target: working-tree | commit
  targetId
  changeId
  oldPath
  path
  binary
  hunks[] { header, lines[] { kind, oldLine, newLine, text } }
}
```

`ScmService.load({ workspacePath, branchName })` returns repository/status data for an inspection branch. `ScmService.history(...)` returns a detached ordered commit list. `GitReviewService.diff(...)` returns one validated file diff. `GitReviewService.setViewed(...)` returns the complete current target review state so React replaces progress atomically.

Inspection branch selection is deliberately not checkout. The current branch is fixture-owned repository metadata; selecting another branch changes review/history context only and never changes the W02/W03 canonical working tree.

## Baseline and Working-Tree Comparison

- Each repository fixture owns HEAD and index file records keyed by stable node ID when a tracked node survives. Historical deleted records retain their path/content without requiring a current node.
- The store traverses `MockWorkspaceFileStore.loadTree()` and projects saved documents with `loadDocument()`. Unsaved React drafts are absent by construction.
- HEAD versus index produces staged changes. Index versus current saved working tree produces unstaged/untracked/conflicted changes. The same node may therefore have two distinct change IDs, one per area.
- A stable node ID with a new path is a rename. A baseline node absent from the current tree is deleted. A current node absent from both HEAD and index is untracked. Content/size changes at the same path are modified.
- Fixture conflict metadata overrides ordinary comparison for the named change but still validates current workspace/path identity.
- Text-like files receive deterministic line diffs. Image/unsupported payloads and fixture-marked binary records return a typed binary notice with no fabricated lines.
- Comparisons and result validation happen on detached values; failures cannot mutate Git review state or the canonical workspace file store.

## History, Diff, and Review State

- Branch fixtures contain ordered commit summaries and detached commit-change/diff records. Hashes, authors, timestamps, subjects, branches, and paths never live in JSX.
- Working-tree review targets use the current repository generation plus inspected branch. Commit review targets use the selected commit hash. Selecting a new branch/target/change clears visible detail before loading.
- Viewed state is keyed by `(workspacePath, branchName, targetKind, targetId, changeId)`. `setViewed` is deterministic Mock memory only; reset reconstructs an empty viewed map.
- Review progress counts only changes in the current target. A late viewed response for another target returns `null` at the controller and cannot alter current progress.

## Controller and App State

The controller tracks active workspace, inspected branch, target, selected change, plus independent epochs:

- repository/history epoch: workspace or branch change invalidates repository and history;
- diff epoch: branch, target, commit, or selected change invalidates the visible diff;
- review epoch: branch/target change or a newer viewed mutation invalidates older review results.

AppShell immediately clears Git data on workspace change and when a new branch/target/change begins loading. Entering or refreshing Git reloads from the shared store, so completed W02/W03 mutations appear without copying Git fields into file/document DTOs. Navigation away preserves detached Git state, Files selection, and W03 drafts; returning refreshes only when explicitly entered/refreshed according to the controller scope.

## UI Composition

- Add `git` to `AppView` and add a Git navigation control in both expanded and collapsed sidebars.
- The Git header shows workspace, explicit Mock capability, repository/current-branch status, inspection-branch selector, and refresh.
- The left pane contains accessible `Changes` and `History` tabs. Changes are grouped by area with typed badges and counts. History shows ordered commit buttons with subject, short hash, author, and time.
- The right pane shows target summary, review progress, mark/unmark viewed, path metadata, binary/conflict/empty states, and a unified diff with fixed line-number columns plus locally scrollable long content.
- The Git view replaces Chat/composer and hides the Pipeline sidebar. It is a first-class app surface, not a T01 Dock implementation.

## Compatibility and Rollback

- W01 workspace service, W02 `FileTreeNode`/controller/view, and W03 document/draft contracts remain unchanged. Git decorations live only in W04 DTOs and view state.
- `MockWorkspaceFileStore` may gain read-only enumeration/projection helpers required for comparison, but W02/W03 mutation semantics and tests must remain green.
- No dependency, package lock, Tauri command, Rust source, or runtime feature switch is added.
- Rollback is the single W04 feature commit; all Git/review state is deterministic memory with no migration.

## Verification Strategy

- Domain/store tests prove fixture integrity, dynamic HEAD/index/working comparisons, stable-ID rename/delete/untracked handling, line diffs, binary/conflict behavior, detachment, reset, and reviewed isolation.
- Service/controller tests prove operation keys, injected errors, active-scope guards, validation, branch/target/change epochs, and stale success/failure suppression.
- Component/AppShell tests prove navigation, status/history/diff/review interaction, W02/W03 refresh integration, unavailable/clean/no-repository/error states, and Files/workbench regression.
- Full gates include hardcoding, all Vitest tests, production build, diff/task validation, 1440x900/1024x768 visual measurements, and Mock-backed Tauri debug build.
