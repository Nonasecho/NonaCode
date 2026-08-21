import { describe, expect, it } from 'vitest';
import {
  buildGitTextDiffHunks,
  cloneGitFileDiff,
  cloneGitHistorySnapshot,
  cloneGitReviewState,
  cloneScmWorkspaceSnapshot,
  compareGitChanges,
  discardGitChangeInput,
  gitChangeAreaPresentation,
  gitChangeCounts,
  gitChangeDisplayPath,
  gitChangePresentation,
  gitDiffInput,
  gitDiffLineCounts,
  gitFileDiffValidationError,
  gitHistoryInput,
  gitHistorySnapshotValidationError,
  gitReviewScopeInput,
  gitReviewTargetPresentation,
  gitReviewStateValidationError,
  gitRepositoryStatePresentation,
  mergeGitHistorySnapshots,
  scmScopeInput,
  scmWorkspaceSnapshotValidationError,
  setGitChangeViewedInput,
  gitWorkingTreeAreas,
  type GitChange,
  type GitFileDiff,
  type GitHistorySnapshot,
  type GitReviewState,
  type ScmWorkspaceSnapshot,
} from './workspaceGit';

const workspacePath = '/work';
const branchName = 'feature/review';

const staged: GitChange = {
  id: 'working:staged:readme',
  nodeId: 'readme',
  area: 'staged',
  status: 'modified',
  oldPath: null,
  path: '/work/README.md',
  binary: false,
  additions: 1,
  deletions: 1,
};

const untracked: GitChange = {
  id: 'working:untracked:new-file',
  nodeId: 'new-file',
  area: 'untracked',
  status: 'untracked',
  oldPath: null,
  path: '/work/new.txt',
  binary: false,
  additions: 1,
  deletions: 0,
};

function snapshot(): ScmWorkspaceSnapshot {
  const changes = [staged, untracked].sort(compareGitChanges);
  return {
    workspacePath,
    repositoryState: 'ready',
    currentBranch: branchName,
    inspectedBranch: branchName,
    branches: [{
      name: branchName,
      kind: 'local',
      current: true,
      upstream: 'origin/feature/review',
      ahead: 2,
      behind: 0,
      headCommit: 'abcdef0123456789',
    }],
    headCommit: 'abcdef0123456789',
    changes,
    counts: gitChangeCounts(changes),
    generation: 2,
  };
}

describe('workspaceGit domain', () => {
  it('builds typed inputs and status/area presentation without UI-owned mappings', () => {
    expect(scmScopeInput(workspacePath)).toEqual({ workspacePath, branchName: null });
    expect(gitHistoryInput(workspacePath, branchName)).toEqual({ workspacePath, branchName });
    expect(gitReviewScopeInput(workspacePath, branchName, 'working-tree', '2')).toEqual({
      workspacePath,
      branchName,
      targetKind: 'working-tree',
      targetId: '2',
    });
    expect(gitDiffInput(workspacePath, branchName, 'working-tree', '2', staged.id).changeId).toBe(staged.id);
    expect(setGitChangeViewedInput(workspacePath, branchName, 'working-tree', '2', staged.id, true).viewed).toBe(true);
    expect(discardGitChangeInput(workspacePath, branchName, '2', staged.id)).toEqual({
      workspacePath,
      branchName,
      targetId: '2',
      changeId: staged.id,
    });
    expect(gitChangePresentation('renamed')).toMatchObject({ labelKey: 'git.status.renamed', code: 'R' });
    expect(gitChangeAreaPresentation('conflicted')).toMatchObject({ labelKey: 'git.area.conflicted', code: 'C' });
    expect(gitWorkingTreeAreas()).toEqual(['staged', 'unstaged', 'untracked', 'conflicted']);
    expect(gitRepositoryStatePresentation('clean')).toMatchObject({ labelKey: 'git.repoState.cleanLabel', tone: 'emerald' });
    expect(gitReviewTargetPresentation('commit')).toMatchObject({ labelKey: 'git.target.commitLabel', tone: 'amber' });
  });

  it('orders and counts staged, unstaged, untracked, conflicted, and commit changes deterministically', () => {
    const conflicted: GitChange = {
      ...staged,
      id: 'working:conflicted:readme',
      area: 'conflicted',
      status: 'conflicted',
    };
    const changes = [untracked, conflicted, staged].sort(compareGitChanges);
    expect(changes.map((change) => change.area)).toEqual(['staged', 'untracked', 'conflicted']);
    expect(gitChangeCounts(changes)).toEqual({
      staged: 1,
      unstaged: 0,
      untracked: 1,
      conflicted: 1,
      total: 3,
    });
  });

  it('builds a bounded unified text hunk with typed line numbers', () => {
    const hunks = buildGitTextDiffHunks('alpha\nbeta\nomega', 'alpha\ngamma\nomega');
    expect(hunks).toHaveLength(1);
    expect(hunks[0].header).toBe('@@ -1,3 +1,3 @@');
    expect(hunks[0].lines).toEqual([
      { kind: 'context', oldLine: 1, newLine: 1, text: 'alpha' },
      { kind: 'deletion', oldLine: 2, newLine: null, text: 'beta' },
      { kind: 'addition', oldLine: null, newLine: 2, text: 'gamma' },
      { kind: 'context', oldLine: 3, newLine: 3, text: 'omega' },
    ]);
    expect(gitDiffLineCounts(hunks)).toEqual({ additions: 1, deletions: 1 });
    expect(buildGitTextDiffHunks('', 'first')).toEqual([{
      header: '@@ -0,0 +1,1 @@',
      lines: [{ kind: 'addition', oldLine: null, newLine: 1, text: 'first' }],
    }]);
  });

  it('validates and deeply clones repository, history, diff, and review outputs', () => {
    const scm = snapshot();
    expect(scmWorkspaceSnapshotValidationError(scm, workspacePath, branchName)).toBeNull();
    const scmClone = cloneScmWorkspaceSnapshot(scm);
    scmClone.branches[0].name = 'changed';
    scmClone.changes[0].path = '/changed';
    expect(scm.branches[0].name).toBe(branchName);
    expect(scm.changes[0].path).not.toBe('/changed');

    const commitChange: GitChange = { ...staged, id: 'commit-change', area: 'commit' };
    const history: GitHistorySnapshot = {
      workspacePath,
      branchName,
      generation: 1,
      commits: [{
        hash: 'abcdef0123456789',
        shortHash: 'abcdef0',
        parentHashes: [],
        branchName,
        authorName: 'Reviewer',
        authoredAt: '2026-07-19T00:00:00.000Z',
        subject: 'Review change',
        additions: 1,
        deletions: 1,
        changes: [commitChange],
      }],
    };
    expect(gitHistorySnapshotValidationError(history, gitHistoryInput(workspacePath, branchName))).toBeNull();
    const historyClone = cloneGitHistorySnapshot(history);
    historyClone.commits[0].changes[0].path = '/changed';
    expect(history.commits[0].changes[0].path).toBe('/work/README.md');

    const diffInput = gitDiffInput(workspacePath, branchName, 'working-tree', '2', staged.id);
    const diff: GitFileDiff = {
      ...diffInput,
      status: staged.status,
      area: staged.area,
      oldPath: staged.oldPath,
      path: staged.path,
      binary: false,
      truncated: false,
      message: null,
      additions: 1,
      deletions: 1,
      hunks: buildGitTextDiffHunks('old', 'new'),
    };
    expect(gitFileDiffValidationError(diff, diffInput)).toBeNull();
    const diffClone = cloneGitFileDiff(diff);
    diffClone.hunks[0].lines[0].text = 'changed';
    expect(diff.hunks[0].lines[0].text).toBe('old');

    const reviewInput = gitReviewScopeInput(workspacePath, branchName, 'working-tree', '2');
    const review: GitReviewState = {
      ...reviewInput,
      changes: [staged, untracked],
      viewedChangeIds: [staged.id],
      viewedChanges: 1,
      totalChanges: 2,
      revision: 2,
    };
    expect(gitReviewStateValidationError(review, reviewInput, [staged.id, untracked.id])).toBeNull();
    const reviewClone = cloneGitReviewState(review);
    reviewClone.viewedChangeIds.push(untracked.id);
    expect(review.viewedChangeIds).toEqual([staged.id]);
  });

  it('rejects malformed scope, ordering, status, line counts, and review leakage', () => {
    expect(scmWorkspaceSnapshotValidationError({ ...snapshot(), workspacePath: '/other' }, workspacePath, branchName))
      .toMatch(/workspace/i);
    const reversed = snapshot();
    reversed.changes.reverse();
    expect(scmWorkspaceSnapshotValidationError(reversed, workspacePath, branchName)).toMatch(/ordered/i);
    const badStatus = snapshot();
    badStatus.changes[1] = { ...badStatus.changes[1], area: 'staged' };
    expect(scmWorkspaceSnapshotValidationError(badStatus, workspacePath, branchName)).toMatch(/untracked/i);

    const input = gitDiffInput(workspacePath, branchName, 'working-tree', '2', staged.id);
    const badDiff: GitFileDiff = {
      ...input,
      status: staged.status,
      area: staged.area,
      oldPath: null,
      path: staged.path,
      binary: false,
      truncated: false,
      message: null,
      additions: 99,
      deletions: 0,
      hunks: buildGitTextDiffHunks('old', 'new'),
    };
    expect(gitFileDiffValidationError(badDiff, input)).toMatch(/counts/i);

    const reviewInput = gitReviewScopeInput(workspacePath, branchName, 'working-tree', '2');
    expect(gitReviewStateValidationError({
      ...reviewInput,
      changes: [staged, untracked],
      viewedChangeIds: ['outside'],
      viewedChanges: 1,
      totalChanges: 2,
      revision: 1,
    }, reviewInput, [staged.id, untracked.id])).toMatch(/outside/i);
  });

  it('splits separated edits into multiple hunks with correct line counts', () => {
    const oldLines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    const newLines = [...oldLines];
    newLines[1] = 'L2 changed';
    newLines[12] = 'L13 changed';

    const hunks = buildGitTextDiffHunks(oldLines.join('\n'), newLines.join('\n'));

    expect(hunks.length).toBe(2);
    const { additions, deletions } = gitDiffLineCounts(hunks);
    expect(additions).toBe(2);
    expect(deletions).toBe(2);
    // Each hunk references exactly one changed line.
    expect(hunks[0].lines.filter((line) => line.kind === 'deletion')).toHaveLength(1);
    expect(hunks[1].lines.filter((line) => line.kind === 'addition')).toHaveLength(1);
  });

  it('produces a single hunk for one contiguous edit and none for identical text', () => {
    expect(buildGitTextDiffHunks('a\nb\nc\nd\ne\n', 'a\nB\nc\nd\ne\n')).toHaveLength(1);
    expect(buildGitTextDiffHunks('same', 'same')).toEqual([]);
  });

  it('splits a repository-relative change path into basename and directory', () => {
    expect(gitChangeDisplayPath('src/app/AppShell.tsx')).toEqual({
      basename: 'AppShell.tsx',
      relativeDir: 'src/app',
    });
    // Windows separators are normalized.
    expect(gitChangeDisplayPath('src\\main.rs')).toEqual({
      basename: 'main.rs',
      relativeDir: 'src',
    });
    // A file at the repository root has no directory.
    expect(gitChangeDisplayPath('README.md')).toEqual({
      basename: 'README.md',
      relativeDir: '',
    });
    // Nested directories collapse to the parent path.
    expect(gitChangeDisplayPath('a/b/c/file.ts')).toEqual({
      basename: 'file.ts',
      relativeDir: 'a/b/c',
    });
  });

  it('merges a light history reload with previously enriched commit changes', () => {
    const commitChange: GitChange = {
      id: 'commit:src/main.rs',
      nodeId: 'src/main.rs',
      area: 'commit',
      status: 'modified',
      oldPath: null,
      path: 'src/main.rs',
      binary: false,
      additions: 3,
      deletions: 1,
    };
    const enriched: GitHistorySnapshot = {
      workspacePath,
      branchName,
      generation: 2,
      commits: [
        {
          hash: 'aaa1111',
          shortHash: 'aaa1111',
          parentHashes: [],
          branchName,
          authorName: 'Tester',
          authoredAt: '2026-01-02T00:00:00Z',
          subject: 'enriched commit',
          additions: 3,
          deletions: 1,
          changes: [commitChange],
        },
      ],
    };
    const light: GitHistorySnapshot = {
      ...enriched,
      generation: 3,
      commits: [
        { ...enriched.commits[0], additions: 0, deletions: 0, changes: [] },
        {
          hash: 'bbb2222',
          shortHash: 'bbb2222',
          parentHashes: [],
          branchName,
          authorName: 'Tester',
          authoredAt: '2026-01-01T00:00:00Z',
          subject: 'new light commit',
          additions: 0,
          deletions: 0,
          changes: [],
        },
      ],
    };

    const merged = mergeGitHistorySnapshots(enriched, light);
    expect(merged.generation).toBe(3);
    expect(merged.commits).toHaveLength(2);
    // The previously enriched commit keeps its file list and counts...
    expect(merged.commits[0].changes).toHaveLength(1);
    expect(merged.commits[0].changes[0]).not.toBe(commitChange);
    expect(merged.commits[0].additions).toBe(3);
    // ...while unknown commits stay light.
    expect(merged.commits[1].changes).toHaveLength(0);

    // A different scope ignores the previous snapshot entirely.
    const otherScope = mergeGitHistorySnapshots(
      { ...enriched, branchName: 'other' },
      light,
    );
    expect(otherScope).toBe(light);
    // No previous snapshot passes the fresh one through.
    expect(mergeGitHistorySnapshots(null, light)).toBe(light);
  });
});
