import { GIT_AREA_ORDER, GIT_AREA_PRESENTATIONS, GIT_REPOSITORY_PRESENTATIONS, GIT_STATUS_PRESENTATIONS, GIT_TARGET_PRESENTATIONS, GIT_WORKING_TREE_AREAS, type DiscardGitChangeInput, type GitBranch, type GitChange, type GitChangeArea, type GitChangeCounts, type GitChangeDisplayPath, type GitChangePresentation, type GitChangeStatus, type GitCommit, type GitDiffInput, type GitDiffLine, type GitFileDiff, type GitHistoryInput, type GitHistorySnapshot, type GitRemoteOpInput, type GitRemoteOpResult, type GitRepositoryState, type GitReviewScopeInput, type GitReviewState, type GitReviewTargetKind, type GitStatePresentation, type ScmScopeInput, type ScmWorkspaceSnapshot, type SetGitChangeViewedInput } from './types';

/**
 * The model helpers: command input factories, presentation projections, clone functions and snapshot merging.
 *
 * Part of the split of the former 936-line `domain/workspaceGit.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function scmScopeInput(workspacePath: string, branchName: string | null = null): ScmScopeInput {
  return { workspacePath, branchName };
}

export function gitHistoryInput(workspacePath: string, branchName: string): GitHistoryInput {
  return { workspacePath, branchName };
}

export function gitReviewScopeInput(
  workspacePath: string,
  branchName: string,
  targetKind: GitReviewTargetKind,
  targetId: string,
): GitReviewScopeInput {
  return { workspacePath, branchName, targetKind, targetId };
}

export function gitDiffInput(
  workspacePath: string,
  branchName: string,
  targetKind: GitReviewTargetKind,
  targetId: string,
  changeId: string,
): GitDiffInput {
  return { workspacePath, branchName, targetKind, targetId, changeId };
}

export function setGitChangeViewedInput(
  workspacePath: string,
  branchName: string,
  targetKind: GitReviewTargetKind,
  targetId: string,
  changeId: string,
  viewed: boolean,
): SetGitChangeViewedInput {
  return { workspacePath, branchName, targetKind, targetId, changeId, viewed };
}

/** Discard a working-tree change (restore modified/deleted, remove untracked). */

export function discardGitChangeInput(
  workspacePath: string,
  branchName: string,
  targetId: string,
  changeId: string,
): DiscardGitChangeInput {
  return { workspacePath, branchName, targetId, changeId };
}

/** Input for a read-write remote operation (`pull` / `push`). */

export function gitRemoteOpInput(
  workspacePath: string,
  branchName: string | null,
): GitRemoteOpInput {
  return { workspacePath, branchName };
}

/** Result of a remote operation: git's own output plus its exit outcome. */

export function cloneGitRemoteOpResult(result: GitRemoteOpResult): GitRemoteOpResult {
  return { success: result.success, message: result.message };
}

export function gitChangePresentation(status: GitChangeStatus): GitChangePresentation {
  return { ...GIT_STATUS_PRESENTATIONS[status] };
}

export function gitChangeAreaPresentation(area: GitChangeArea): GitChangePresentation {
  return { ...GIT_AREA_PRESENTATIONS[area] };
}

export function gitWorkingTreeAreas(): GitChangeArea[] {
  return [...GIT_WORKING_TREE_AREAS];
}

export function gitRepositoryStatePresentation(state: GitRepositoryState): GitStatePresentation {
  return { ...GIT_REPOSITORY_PRESENTATIONS[state] };
}

export function gitReviewTargetPresentation(target: GitReviewTargetKind): GitStatePresentation {
  return { ...GIT_TARGET_PRESENTATIONS[target] };
}

export function compareGitChanges(left: GitChange, right: GitChange): number {
  const area = GIT_AREA_ORDER.indexOf(left.area) - GIT_AREA_ORDER.indexOf(right.area);
  if (area !== 0) return area;
  const path = compareText(left.path, right.path);
  if (path !== 0) return path;
  return compareText(left.id, right.id);
}

/**
 * Split a repository-relative Git change path into a basename and its parent
 * directory, normalizing `/` (and platform `\`) separators. Git change paths
 * are already repository-relative by contract (backend `rela_path`, mock
 * `relPath`), so this is a pure segment split with no workspace-prefix logic.
 */
export function gitChangeDisplayPath(path: string): GitChangeDisplayPath {
  const normalized = path.trim().replace(/\\/g, '/');
  const segments = normalized.split('/').filter((segment) => segment.length > 0);
  const basename = segments[segments.length - 1] ?? normalized;
  const relativeDir = segments.slice(0, -1).join('/');
  return { basename, relativeDir };
}

export function gitChangeCounts(changes: readonly GitChange[]): GitChangeCounts {
  const counts: GitChangeCounts = {
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflicted: 0,
    total: 0,
  };
  for (const change of changes) {
    if (change.area === 'commit') continue;
    counts[change.area] += 1;
    counts.total += 1;
  }
  return counts;
}

export function cloneGitBranch(branch: GitBranch): GitBranch {
  return { ...branch };
}

export function cloneGitChange(change: GitChange): GitChange {
  return { ...change };
}

export function cloneScmWorkspaceSnapshot(snapshot: ScmWorkspaceSnapshot): ScmWorkspaceSnapshot {
  return {
    ...snapshot,
    branches: snapshot.branches.map(cloneGitBranch),
    changes: snapshot.changes.map(cloneGitChange),
    counts: { ...snapshot.counts },
  };
}

export function cloneGitCommit(commit: GitCommit): GitCommit {
  return {
    ...commit,
    parentHashes: [...commit.parentHashes],
    changes: commit.changes.map(cloneGitChange),
  };
}

export function cloneGitHistorySnapshot(snapshot: GitHistorySnapshot): GitHistorySnapshot {
  return {
    ...snapshot,
    commits: snapshot.commits.map(cloneGitCommit),
  };
}

/**
 * Merge a freshly loaded history into the previous one, preserving per-commit
 * change lists the review projection already enriched. Backend history is
 * intentionally light (`changes: []`); a reload must not clobber the file
 * lists the user is looking at. A commit that the fresh snapshot itself
 * carries changes for keeps the fresh data.
 */
export function mergeGitHistorySnapshots(
  previous: GitHistorySnapshot | null,
  next: GitHistorySnapshot,
): GitHistorySnapshot {
  if (
    !previous
    || previous.workspacePath !== next.workspacePath
    || previous.branchName !== next.branchName
  ) {
    return next;
  }
  const enriched = new Map(
    previous.commits
      .filter((commit) => commit.changes.length > 0)
      .map((commit) => [commit.hash, commit]),
  );
  if (enriched.size === 0) return next;
  let changed = false;
  const commits = next.commits.map((commit) => {
    if (commit.changes.length > 0) return commit;
    const prior = enriched.get(commit.hash);
    if (!prior) return commit;
    changed = true;
    return {
      ...commit,
      additions: prior.additions,
      deletions: prior.deletions,
      changes: prior.changes.map(cloneGitChange),
    };
  });
  return changed ? { ...next, commits } : next;
}

export function cloneGitDiffLine(line: GitDiffLine): GitDiffLine {
  return { ...line };
}

export function cloneGitFileDiff(diff: GitFileDiff): GitFileDiff {
  return {
    ...diff,
    hunks: diff.hunks.map((hunk) => ({
      ...hunk,
      lines: hunk.lines.map(cloneGitDiffLine),
    })),
  };
}

export function cloneGitReviewState(state: GitReviewState): GitReviewState {
  return {
    ...state,
    changes: state.changes.map(cloneGitChange),
    viewedChangeIds: [...state.viewedChangeIds],
  };
}

export function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
