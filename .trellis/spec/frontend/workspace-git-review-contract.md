# Workspace Git Status and Review Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code defines Git/SCM domain data, changes repository fixtures or working-tree comparison, loads branch history or unified diffs, stores viewed progress, coordinates Git request races, renders the first-class Git view, or composes a future SCM adapter. W04 is deterministic, workspace-scoped, Mock-first, and read-only. Real repository discovery, host filesystem reads, Git subprocesses, Tauri commands, checkout, stage, discard, commit, push, pull, merge, rebase, conflict resolution, provider review APIs, and generic Dock work remain out of scope.

## 2. Signatures

The replaceable boundaries use camelCase domain models only:

```typescript
interface ScmService {
  readonly capabilities: ScmCapabilities;
  load(input: ScmScopeInput): Promise<ScmWorkspaceSnapshot>;
  history(input: GitHistoryInput): Promise<GitHistorySnapshot>;
}

interface GitReviewService {
  readonly capabilities: GitReviewCapabilities;
  diff(input: GitDiffInput): Promise<GitFileDiff>;
  review(input: GitReviewScopeInput): Promise<GitReviewState>;
  setViewed(input: SetGitChangeViewedInput): Promise<GitReviewState>;
}

interface ScmWorkspaceSnapshot {
  workspacePath: string;
  repositoryState: 'ready' | 'clean' | 'no-repository';
  currentBranch: string | null;
  inspectedBranch: string | null;
  branches: GitBranch[];
  headCommit: string | null;
  changes: GitChange[];
  counts: GitChangeCounts;
  generation: number;
}

interface GitChange {
  id: string;
  nodeId: string | null;
  area: 'staged' | 'unstaged' | 'untracked' | 'conflicted' | 'commit';
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';
  oldPath: string | null;
  path: string;
  binary: boolean;
  additions: number;
  deletions: number;
}
```
`WorkspaceGitController` exposes `loadRepository`, `loadHistory`, `loadDiff`, `loadReview`, and `setViewed`, each returning `T | null`. `null` means a newer workspace, branch, target, selected change, or request replaced the operation; React must not change current loading, error, repository, history, diff, or review projection from that completion.

## 3. Contracts

- `src/domain/workspaceGit.ts` owns Git enums, DTOs, typed inputs, presentation catalogs, deterministic ordering/counting, clone/validation helpers, and bounded text-diff construction. Components must not own business branch names, commit data, paths, authors, status arrays, or label maps.
- `src/contracts/ScmService.ts` owns repository/status/history reads. `src/contracts/GitReviewService.ts` owns diff reads and session-memory viewed mutations. React imports these domain/service boundaries, never fixture shapes or transport DTOs.
- `gitRepositoryFixtures.ts` owns default changed, POSIX clean, Windows long-path, and legacy no-repository scenarios. HEAD/index baselines stay independent from `MockWorkspaceFileStore`; current saved documents are projected with read-only `loadDocuments(workspacePath)`.
- Stable file node ID is tracked identity. A surviving ID at another path is renamed; a baseline ID absent from the tree is deleted; a runtime ID absent from HEAD/index is untracked. The same node may have separate staged and unstaged change IDs. Historical deleted paths may have `nodeId: null`.
- HEAD versus index produces staged changes. Index versus the shared saved working tree produces unstaged, untracked, and conflict changes. W02 create/rename/delete and successful W03 saves appear on the next Git load; unsaved React drafts never enter the store and therefore never enter Git status or diff.
- Branch selection is inspection context only. It changes repository/history/diff inputs but never performs checkout, rewrites Files state, discards drafts, or mutates any real repository. The UI must state this boundary visibly.
- Working-tree review target ID is the repository generation string. Commit review target ID is the full commit hash. Viewed state is keyed by `(workspacePath, branchName, targetKind, targetId, changeId)` and resets only with the Mock store lifecycle.
- Text diffs are deterministic and linear for the Mock comparison. Rendering is capped at 262,144 bytes and 10,000 lines. Binary or oversized results return a typed message and no hunks; conflicts, renames, deletions, and empty text diffs remain explicit.
- `WorkspaceGitController` owns independent repository, history, diff, and review epochs. AppShell additionally uses request tokens so loading flags from replaced promises cannot clear a newer request. Workspace/branch/target/change selection clears stale detail before issuing new reads.
- Git is a first-class `AppView` in expanded and collapsed navigation. It replaces Chat/composer, hides the Pipeline sidebar, and uses a bounded two-pane layout with local navigation/diff scrolling. Files selection and stable-node W03 drafts survive navigation away and back.
- `createAppServices` composes one shared `MockWorkspaceFileStore`, one `MockGitRepositoryStore`, and Mock `ScmService`/`GitReviewService` for browser and Tauri runtime. No placeholder Tauri invoke, Rust command, package dependency, Node Git library, shell command, or host repository read is allowed.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Repository request workspace/branch differs from controller scope | `AppError('VALIDATION_ERROR')`; service is not called |
| History request differs from active workspace/branch | `VALIDATION_ERROR` |
| Diff or viewed request differs from active target/selected change | `VALIDATION_ERROR` |
| Returned repository has wrong scope, branch metadata, ordering, counts, or change invariants | Controller throws `VALIDATION_ERROR` |
| Returned history has wrong branch, duplicate/invalid commits, or non-descending timestamps | Controller throws `VALIDATION_ERROR` |
| Returned diff has wrong scope, invalid line numbers/counts, or binary/truncated hunks | Controller throws `VALIDATION_ERROR` |
| Returned review leaks another target/change or has invalid totals/revision | Controller throws `VALIDATION_ERROR` |
| Older repository/history/diff/review success or failure resolves after replacement | Controller returns `null`; current UI state is untouched |
| Workspace is unavailable | Explicit unavailable Git state; no SCM request |
| Fixture has no repository | `repositoryState: 'no-repository'` with no branches, history target, or changes |
| Repository is clean | Explicit clean state with history still available |
| Current load fails | Layer-specific inline error and retry; stale detail stays cleared |
| Binary or oversized diff | Bounded typed fallback; no fabricated text lines |

## 5. Good / Base / Bad Cases

- Good: save a W03 document, enter or refresh Git, and see the shared saved content in an unstaged diff; an unsaved editor draft remains absent.
- Good: create, rename, or delete through W02, then refresh Git and classify the stable node as untracked, renamed, or deleted without adding Git fields to file/document DTOs.
- Good: inspect `main`, browse its history, mark one commit file viewed, switch targets, and observe isolated progress without checkout or Files state loss.
- Base: POSIX workspace is clean but still exposes branches/history; legacy workspace explicitly reports no repository; Windows workspace keeps its long path inside local scroll panes.
- Base: an empty text change has no hunks, while binary/truncated changes show typed fallback copy and conflicts show read-only guidance.
- Bad: read `.git`, call Git CLI/Tauri, key tracked identity by path, include unsaved React drafts, share viewed IDs across targets, accept a late old branch/change, or place fixture/status arrays in JSX.

## 6. Tests Required

- Domain/fixtures: enums and typed inputs, presentation catalogs, deterministic ordering/counts, deep cloning, complete repository/history/diff/review validation, fixture/tree identity, long paths, binary/conflict/no-repository data, and diff bounds.
- Store/services: HEAD/index/working comparison, staged plus unstaged identity, create/rename/delete/save projection, detached results, generation, branch history, text/binary/commit diff, viewed isolation, reset/instance isolation, deterministic operation keys/delays/errors.
- Controller: active-scope rejection, invalid current outputs, replacement, workspace/branch/target/change switches, stale success/failure, and independent repository/history/diff/review epochs.
- Components: branch inspection copy, Changes/History, all status groups, commit/file selection, unified line numbers/colors, rename/delete/binary/conflict/empty states, viewed/unviewed progress, loading/error/retry, accessible names, and local overflow classes.
- AppShell: expanded/collapsed Git navigation, Chat/composer/Pipeline hiding, workspace reload, old workspace/change suppression, W02/W03 refresh integration, unsaved-draft exclusion, Files return with draft intact, and workbench regression.
- Full gates: `pnpm check:hardcoding`, focused Git/Files/document/AppShell tests, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, 1440x900 and 1024x768 browser overflow checks, Mock-backed `pnpm tauri build --debug --no-bundle`, and post-merge master regression.

## 7. Wrong vs Correct

Wrong: derive Git status from path-keyed React drafts or call a host command from the component.

```typescript
const changed = editorDraft !== headText;
await invoke('git_status', { cwd: workspace.path });
setViewedIds([...viewedIds, change.path]);
```

Correct: load the shared saved Mock projection through scoped services and accept only current controller results.

```typescript
gitController.setActiveWorkspacePath(workspace.path);
gitController.setInspectionBranch(branchName);

const snapshot = await gitController.loadRepository(
  scmScopeInput(workspace.path, branchName),
);
if (snapshot) {
  setRepository(snapshot);
  gitController.setReviewTarget({
    kind: 'working-tree',
    id: String(snapshot.generation),
  });
}
```
