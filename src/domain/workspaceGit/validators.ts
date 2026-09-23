import { compareGitChanges, gitChangeCounts } from './model';
import { canonicalText, positiveLine } from './primitives';
import { type GitBranch, type GitChange, type GitChangeCounts, type GitCommit, type GitDiffInput, type GitFileDiff, type GitHistoryInput, type GitHistorySnapshot, type GitReviewScopeInput, type GitReviewState, type ScmWorkspaceSnapshot } from './types';

/**
 * Validation: one validator per snapshot, change, commit and review state.
 *
 * Part of the split of the former 936-line `domain/workspaceGit.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function gitChangeValidationError(change: GitChange): string | null {
  if (!canonicalText(change.id)) return 'Git change ID is required';
  if (!canonicalText(change.path)) return 'Git change path is required';
  if (change.nodeId !== null && !canonicalText(change.nodeId)) return 'Git change node ID is invalid';
  if (!Number.isInteger(change.additions) || change.additions < 0) return 'Git additions must be a non-negative integer';
  if (!Number.isInteger(change.deletions) || change.deletions < 0) return 'Git deletions must be a non-negative integer';
  if (change.binary && (change.additions !== 0 || change.deletions !== 0)) {
    return 'Binary Git changes cannot invent line counts';
  }
  if (change.status === 'renamed') {
    if (!canonicalText(change.oldPath ?? '') || change.oldPath === change.path) {
      return 'Renamed Git changes require distinct old and new paths';
    }
  } else if (change.oldPath !== null) {
    return 'Only renamed Git changes may include an old path';
  }
  if (change.status !== 'deleted' && change.nodeId === null) {
    return 'Current Git changes require a stable node ID';
  }
  if (change.area === 'untracked' && change.status !== 'untracked') {
    return 'Untracked Git area requires untracked status';
  }
  if (change.area === 'conflicted' && change.status !== 'conflicted') {
    return 'Conflicted Git area requires conflicted status';
  }
  if (change.status === 'untracked' && change.area !== 'untracked') {
    return 'Untracked Git status requires untracked area';
  }
  if (change.status === 'conflicted' && change.area !== 'conflicted') {
    return 'Conflicted Git status requires conflicted area';
  }
  if (change.area === 'commit' && (change.status === 'untracked' || change.status === 'conflicted')) {
    return 'Commit changes cannot be untracked or conflicted';
  }
  return null;
}

export function scmWorkspaceSnapshotValidationError(
  snapshot: ScmWorkspaceSnapshot,
  expectedWorkspacePath: string = snapshot.workspacePath,
  expectedBranchName: string | null = snapshot.inspectedBranch,
): string | null {
  if (!canonicalText(snapshot.workspacePath) || snapshot.workspacePath !== expectedWorkspacePath) {
    return 'SCM snapshot belongs to another workspace';
  }
  if (!Number.isInteger(snapshot.generation) || snapshot.generation < 0) {
    return 'SCM snapshot generation must be a non-negative integer';
  }
  if (snapshot.repositoryState === 'no-repository') {
    if (
      snapshot.currentBranch !== null
      || snapshot.inspectedBranch !== null
      || snapshot.headCommit !== null
      || snapshot.branches.length > 0
      || snapshot.changes.length > 0
      || snapshot.counts.total !== 0
    ) {
      return 'No-repository SCM snapshot must not expose repository data';
    }
    return countsValidationError(snapshot.changes, snapshot.counts);
  }

  const currentBranchName = snapshot.currentBranch;
  const inspectedBranchName = snapshot.inspectedBranch;
  if (
    currentBranchName === null
    || inspectedBranchName === null
    || !canonicalText(currentBranchName)
    || !canonicalText(inspectedBranchName)
  ) {
    return 'Repository SCM snapshot requires current and inspected branches';
  }
  if (expectedBranchName !== null && snapshot.inspectedBranch !== expectedBranchName) {
    return 'SCM snapshot returned another inspection branch';
  }
  if (!canonicalText(snapshot.headCommit ?? '')) return 'Repository SCM snapshot requires a head commit';
  if (snapshot.branches.length === 0) return 'Repository SCM snapshot requires branches';
  const branchNames = new Set<string>();
  let currentBranches = 0;
  for (const branch of snapshot.branches) {
    const error = gitBranchValidationError(branch);
    if (error) return error;
    if (branchNames.has(branch.name)) return 'SCM branch names must be unique';
    branchNames.add(branch.name);
    if (branch.current) currentBranches += 1;
  }
  if (currentBranches !== 1 || !branchNames.has(inspectedBranchName)) {
    return 'SCM snapshot current or inspected branch is invalid';
  }
  const current = snapshot.branches.find((branch) => branch.current);
  const inspected = snapshot.branches.find((branch) => branch.name === inspectedBranchName);
  if (current?.name !== currentBranchName || inspected?.headCommit !== snapshot.headCommit) {
    return 'SCM snapshot branch metadata is inconsistent';
  }

  const changeIds = new Set<string>();
  for (let index = 0; index < snapshot.changes.length; index += 1) {
    const change = snapshot.changes[index];
    const error = gitChangeValidationError(change);
    if (error) return error;
    if (change.area === 'commit') return 'SCM working snapshot cannot include commit-area changes';
    if (changeIds.has(change.id)) return 'SCM change IDs must be unique';
    changeIds.add(change.id);
    if (index > 0 && compareGitChanges(snapshot.changes[index - 1], change) > 0) {
      return 'SCM changes must be deterministically ordered';
    }
  }
  const countError = countsValidationError(snapshot.changes, snapshot.counts);
  if (countError) return countError;
  if (snapshot.repositoryState === 'clean' && snapshot.changes.length !== 0) {
    return 'Clean SCM snapshot cannot include changes';
  }
  if (snapshot.repositoryState === 'ready' && snapshot.changes.length === 0) {
    return 'Ready SCM snapshot requires at least one change';
  }
  return null;
}

export function gitHistorySnapshotValidationError(
  snapshot: GitHistorySnapshot,
  input: GitHistoryInput,
): string | null {
  if (snapshot.workspacePath !== input.workspacePath || snapshot.branchName !== input.branchName) {
    return 'Git history scope does not match the request';
  }
  if (!Number.isInteger(snapshot.generation) || snapshot.generation < 0) {
    return 'Git history generation must be a non-negative integer';
  }
  const hashes = new Set<string>();
  for (let index = 0; index < snapshot.commits.length; index += 1) {
    const commit = snapshot.commits[index];
    const error = gitCommitValidationError(commit, input.branchName);
    if (error) return error;
    if (hashes.has(commit.hash)) return 'Git history commit hashes must be unique';
    hashes.add(commit.hash);
    // No cross-commit time ordering check: the backend walks newest-first by
    // COMMIT time, while `authoredAt` carries the AUTHOR time. Rebases and
    // cherry-picks legitimately reorder author dates, so enforcing
    // monotonicity here would reject ordinary repositories wholesale.
  }
  return null;
}

export function gitFileDiffValidationError(diff: GitFileDiff, input: GitDiffInput): string | null {
  if (
    diff.workspacePath !== input.workspacePath
    || diff.branchName !== input.branchName
    || diff.targetKind !== input.targetKind
    || diff.targetId !== input.targetId
    || diff.changeId !== input.changeId
  ) {
    return 'Git diff scope does not match the request';
  }
  if (!canonicalText(diff.path)) return 'Git diff path is required';
  if (!Number.isInteger(diff.additions) || diff.additions < 0 || !Number.isInteger(diff.deletions) || diff.deletions < 0) {
    return 'Git diff line counts must be non-negative integers';
  }
  if ((diff.binary || diff.truncated) && (diff.hunks.length > 0 || !canonicalText(diff.message ?? ''))) {
    return 'Binary or truncated Git diff requires a message and no hunks';
  }
  if (!diff.binary && !diff.truncated && diff.message !== null) {
    return 'Text Git diff must not include a fallback message';
  }
  let additions = 0;
  let deletions = 0;
  for (const hunk of diff.hunks) {
    if (!canonicalText(hunk.header)) return 'Git diff hunk header is required';
    for (const line of hunk.lines) {
      if (line.kind === 'context') {
        if (!positiveLine(line.oldLine) || !positiveLine(line.newLine)) return 'Context diff lines require both line numbers';
      } else if (line.kind === 'addition') {
        if (line.oldLine !== null || !positiveLine(line.newLine)) return 'Addition diff lines require only a new line number';
        additions += 1;
      } else if (line.kind === 'deletion') {
        if (!positiveLine(line.oldLine) || line.newLine !== null) return 'Deletion diff lines require only an old line number';
        deletions += 1;
      } else {
        return 'Git diff line kind is invalid';
      }
    }
  }
  if (additions !== diff.additions || deletions !== diff.deletions) {
    return 'Git diff line counts do not match its hunks';
  }
  return null;
}

export function gitReviewStateValidationError(
  state: GitReviewState,
  input: GitReviewScopeInput,
  expectedChangeIds?: readonly string[],
): string | null {
  if (
    state.workspacePath !== input.workspacePath
    || state.branchName !== input.branchName
    || state.targetKind !== input.targetKind
    || state.targetId !== input.targetId
  ) {
    return 'Git review state scope does not match the request';
  }
  if (!Number.isInteger(state.revision) || state.revision < 1) return 'Git review revision must be positive';
  if (!Number.isInteger(state.totalChanges) || state.totalChanges < 0) return 'Git review total must be non-negative';
  if (!Number.isInteger(state.viewedChanges) || state.viewedChanges < 0) return 'Git review viewed count must be non-negative';
  if (state.totalChanges !== state.changes.length) return 'Git review total does not match its change list';
  const changeIds = new Set<string>();
  for (const change of state.changes) {
    const error = gitChangeValidationError(change);
    if (error) return error;
    if (changeIds.has(change.id)) return 'Git review change IDs must be unique';
    changeIds.add(change.id);
  }
  const viewed = new Set(state.viewedChangeIds);
  if (viewed.size !== state.viewedChangeIds.length || viewed.size !== state.viewedChanges) {
    return 'Git review viewed IDs must be unique and match the count';
  }
  if (state.viewedChanges > state.totalChanges) return 'Git review viewed count exceeds the target total';
  if (state.viewedChangeIds.some((changeId) => !changeIds.has(changeId))) {
    return 'Git review contains a viewed change outside the target';
  }
  if (expectedChangeIds) {
    const expected = new Set(expectedChangeIds);
    if (state.totalChanges !== expected.size) return 'Git review total does not match the target';
    if (state.viewedChangeIds.some((changeId) => !expected.has(changeId))) {
      return 'Git review contains a change outside the target';
    }
  }
  return null;
}

export function gitBranchValidationError(branch: GitBranch): string | null {
  if (!canonicalText(branch.name) || !canonicalText(branch.headCommit)) return 'Git branch name and head commit are required';
  if (branch.upstream !== null && !canonicalText(branch.upstream)) return 'Git branch upstream is invalid';
  if (!Number.isInteger(branch.ahead) || branch.ahead < 0 || !Number.isInteger(branch.behind) || branch.behind < 0) {
    return 'Git branch ahead/behind counts must be non-negative integers';
  }
  return null;
}

export function gitCommitValidationError(commit: GitCommit, expectedBranchName: string): string | null {
  if (
    !canonicalText(commit.hash)
    || !canonicalText(commit.shortHash)
    || !commit.hash.startsWith(commit.shortHash)
    || commit.shortHash.length > commit.hash.length
  ) {
    return 'Git commit hash metadata is invalid';
  }
  if (commit.branchName !== expectedBranchName) return 'Git commit belongs to another branch';
  if (!canonicalText(commit.authorName) || !canonicalText(commit.authoredAt) || !canonicalText(commit.subject)) {
    return 'Git commit author, time, and subject are required';
  }
  if (new Set(commit.parentHashes).size !== commit.parentHashes.length) return 'Git commit parent hashes must be unique';
  if (!Number.isInteger(commit.additions) || commit.additions < 0 || !Number.isInteger(commit.deletions) || commit.deletions < 0) {
    return 'Git commit line counts must be non-negative integers';
  }
  const ids = new Set<string>();
  let additions = 0;
  let deletions = 0;
  for (const change of commit.changes) {
    const error = gitChangeValidationError(change);
    if (error) return error;
    if (change.area !== 'commit') return 'Git commit changes require commit area';
    if (ids.has(change.id)) return 'Git commit change IDs must be unique';
    ids.add(change.id);
    additions += change.additions;
    deletions += change.deletions;
  }
  if (additions !== commit.additions || deletions !== commit.deletions) {
    return 'Git commit line counts do not match its changes';
  }
  return null;
}

export function countsValidationError(changes: readonly GitChange[], counts: GitChangeCounts): string | null {
  const expected = gitChangeCounts(changes);
  return expected.staged === counts.staged
    && expected.unstaged === counts.unstaged
    && expected.untracked === counts.untracked
    && expected.conflicted === counts.conflicted
    && expected.total === counts.total
    ? null
    : 'SCM change counts do not match its changes';
}
