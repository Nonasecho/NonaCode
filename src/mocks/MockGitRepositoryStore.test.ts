import { describe, expect, it } from 'vitest';
import {
  gitDiffInput,
  gitHistoryInput,
  gitReviewScopeInput,
  scmScopeInput,
  setGitChangeViewedInput,
} from '../domain/workspaceGit';
import { saveWorkspaceDocumentInput } from '../domain/workspaceDocument';
import { AppError } from '../shared/types';
import {
  cloneInitialGitRepositoryFixtures,
  initialGitRepositoryFixtures,
} from './fixtures/gitRepositoryFixtures';
import { MockGitRepositoryStore } from './MockGitRepositoryStore';
import { MockWorkspaceFileStore } from './MockWorkspaceFileStore';

const DEFAULT_WORKSPACE = '/mock/workspace';
const WINDOWS_WORKSPACE = 'D:\\code\\WindowsProject';

describe('MockGitRepositoryStore', () => {
  it('validates fixtures and projects changed, clean, Windows, and no-repository workspaces', () => {
    const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const changed = store.load(scmScopeInput(DEFAULT_WORKSPACE));
    expect(changed).toMatchObject({
      repositoryState: 'ready',
      currentBranch: 'feature/workspace-review',
      inspectedBranch: 'feature/workspace-review',
      generation: 1,
      counts: {
        staged: 3,
        unstaged: 2,
        untracked: 1,
        conflicted: 1,
        total: 7,
      },
    });
    expect(changed.changes.map((change) => [change.area, change.status, change.nodeId])).toEqual([
      ['staged', 'modified', 'file-root-readme'],
      ['staged', 'renamed', 'file-asset-overview'],
      ['staged', 'modified', 'file-config-agents'],
      ['unstaged', 'deleted', 'git-deleted-changelog'],
      ['unstaged', 'modified', 'file-root-readme'],
      ['untracked', 'untracked', 'file-root-archive'],
      ['conflicted', 'conflicted', 'file-config-agents'],
    ]);

    expect(store.load(scmScopeInput('/home/user/projects/posix-project'))).toMatchObject({
      repositoryState: 'clean',
      currentBranch: 'main',
      changes: [],
    });
    expect(store.load(scmScopeInput(WINDOWS_WORKSPACE))).toMatchObject({
      repositoryState: 'ready',
      counts: { unstaged: 1, total: 1 },
    });
    expect(store.load(scmScopeInput('/home/user/projects/legacy-project'))).toMatchObject({
      repositoryState: 'no-repository',
      currentBranch: null,
      branches: [],
      changes: [],
    });
  });

  it('keeps non-current branch inspection read-only and branch-scoped history ordered', () => {
    const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const main = store.load(scmScopeInput(DEFAULT_WORKSPACE, 'main'));
    expect(main).toMatchObject({
      repositoryState: 'clean',
      currentBranch: 'feature/workspace-review',
      inspectedBranch: 'main',
      headCommit: '9e82d74433aabbccddeeff001122334455667788',
      changes: [],
    });

    const currentHistory = store.history(gitHistoryInput(DEFAULT_WORKSPACE, 'feature/workspace-review'));
    expect(currentHistory.commits.map((commit) => commit.subject)).toEqual([
      'Add workspace review shell',
      'Seed deterministic workspace documents',
    ]);
    expect(currentHistory.commits[0]).toMatchObject({
      shortHash: 'f4c3b2a',
      authorName: '林墨',
      additions: 5,
      deletions: 1,
    });
    expect(store.history(gitHistoryInput(DEFAULT_WORKSPACE, 'main')).commits).toHaveLength(1);
    expectAppError(() => store.load(scmScopeInput(DEFAULT_WORKSPACE, 'missing')), 'NOT_FOUND');
  });

  it('returns text, rename, conflict, binary, and commit diffs without shared mutation', () => {
    const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const snapshot = store.load(scmScopeInput(DEFAULT_WORKSPACE));
    const targetId = String(snapshot.generation);

    const stagedReadme = store.diff(gitDiffInput(
      DEFAULT_WORKSPACE,
      snapshot.inspectedBranch!,
      'working-tree',
      targetId,
      'working:staged:file-root-readme',
    ));
    expect(stagedReadme).toMatchObject({
      status: 'modified',
      area: 'staged',
      binary: false,
      truncated: false,
    });
    expect(stagedReadme.hunks[0].lines.some((line) => line.kind === 'addition')).toBe(true);

    const renamed = store.diff(gitDiffInput(
      DEFAULT_WORKSPACE,
      snapshot.inspectedBranch!,
      'working-tree',
      targetId,
      'working:staged:file-asset-overview',
    ));
    expect(renamed).toMatchObject({
      status: 'renamed',
      oldPath: '/mock/workspace/assets/workspace-overview.png',
      path: '/mock/workspace/assets/history-search.png',
      binary: true,
    });

    const conflicted = store.diff(gitDiffInput(
      DEFAULT_WORKSPACE,
      snapshot.inspectedBranch!,
      'working-tree',
      targetId,
      'working:conflicted:file-config-agents',
    ));
    expect(conflicted).toMatchObject({ status: 'conflicted', binary: false });
    expect(conflicted.hunks).not.toHaveLength(0);

    const binary = store.diff(gitDiffInput(
      DEFAULT_WORKSPACE,
      snapshot.inspectedBranch!,
      'working-tree',
      targetId,
      'working:untracked:file-root-archive',
    ));
    expect(binary).toMatchObject({ binary: true, additions: 0, deletions: 0, hunks: [] });
    expect(binary.message).toMatch(/二进制/);

    const history = store.history(gitHistoryInput(DEFAULT_WORKSPACE, snapshot.inspectedBranch!));
    const commit = history.commits[0];
    const commitDiff = store.diff(gitDiffInput(
      DEFAULT_WORKSPACE,
      snapshot.inspectedBranch!,
      'commit',
      commit.hash,
      commit.changes[0].id,
    ));
    expect(commitDiff).toMatchObject({ targetKind: 'commit', targetId: commit.hash, area: 'commit' });

    stagedReadme.hunks[0].lines[0].text = 'outside mutation';
    expect(store.diff(gitDiffInput(
      DEFAULT_WORKSPACE,
      snapshot.inspectedBranch!,
      'working-tree',
      targetId,
      'working:staged:file-root-readme',
    )).hunks[0].lines[0].text).not.toBe('outside mutation');
  });

  it('derives saved W02/W03 create, rename, delete, and content changes from the shared store', () => {
    const workspaceStore = new MockWorkspaceFileStore();
    const gitStore = new MockGitRepositoryStore(workspaceStore);
    const before = gitStore.load(scmScopeInput(DEFAULT_WORKSPACE));

    const created = workspaceStore.create({
      workspacePath: DEFAULT_WORKSPACE,
      parentPath: DEFAULT_WORKSPACE,
      kind: 'file',
      name: 'runtime.md',
    }, 'runtime-git-file', '2026-07-19T04:00:00.000Z');
    const afterCreate = gitStore.load(scmScopeInput(DEFAULT_WORKSPACE));
    expect(afterCreate.generation).toBe(before.generation + 1);
    expect(afterCreate.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: 'runtime-git-file', area: 'untracked', status: 'untracked' }),
    ]));

    workspaceStore.rename({
      workspacePath: DEFAULT_WORKSPACE,
      path: '/mock/workspace/package.json',
      name: 'package.mock.json',
    }, '2026-07-19T04:00:01.000Z');
    const packageDocument = workspaceStore.loadDocument(
      DEFAULT_WORKSPACE,
      'file-root-package',
      '/mock/workspace/package.mock.json',
    );
    workspaceStore.save(saveWorkspaceDocumentInput(
      DEFAULT_WORKSPACE,
      packageDocument.nodeId,
      packageDocument.path,
      packageDocument.revision,
      '{\n  "name": "changed"\n}\n',
    ), '2026-07-19T04:00:02.000Z');
    workspaceStore.delete({ workspacePath: DEFAULT_WORKSPACE, path: '/mock/workspace/notes.txt' });

    const changed = gitStore.load(scmScopeInput(DEFAULT_WORKSPACE));
    expect(changed.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: 'file-root-package', area: 'unstaged', status: 'renamed', path: '/mock/workspace/package.mock.json' }),
      expect.objectContaining({ nodeId: 'file-root-notes', area: 'unstaged', status: 'deleted' }),
      expect.objectContaining({ nodeId: 'runtime-git-file', area: 'untracked', status: 'untracked' }),
    ]));
    expectAppError(() => gitStore.diff(gitDiffInput(
      DEFAULT_WORKSPACE,
      changed.inspectedBranch!,
      'working-tree',
      String(before.generation),
      'working:unstaged:file-root-package',
    )), 'VALIDATION_ERROR');
  });

  it('keeps viewed state target-scoped, detached, resettable, and instance-isolated', () => {
    const first = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const second = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const snapshot = first.load(scmScopeInput(DEFAULT_WORKSPACE));
    const scope = gitReviewScopeInput(
      DEFAULT_WORKSPACE,
      snapshot.inspectedBranch!,
      'working-tree',
      String(snapshot.generation),
    );
    const initial = first.review(scope);
    expect(initial).toMatchObject({ viewedChanges: 0, totalChanges: 7, revision: 1 });

    const viewed = first.setViewed(setGitChangeViewedInput(
      scope.workspacePath,
      scope.branchName,
      scope.targetKind,
      scope.targetId,
      snapshot.changes[0].id,
      true,
    ));
    expect(viewed).toMatchObject({ viewedChanges: 1, revision: 2 });
    viewed.viewedChangeIds.push('outside');
    expect(first.review(scope).viewedChangeIds).toEqual([snapshot.changes[0].id]);
    expect(second.review(scope).viewedChanges).toBe(0);

    const history = first.history(gitHistoryInput(DEFAULT_WORKSPACE, scope.branchName));
    const commitScope = gitReviewScopeInput(DEFAULT_WORKSPACE, scope.branchName, 'commit', history.commits[0].hash);
    expect(first.review(commitScope)).toMatchObject({ viewedChanges: 0, totalChanges: 2 });

    first.reset();
    expect(first.review(scope).viewedChanges).toBe(0);
  });

  it('rejects duplicate workspaces, invalid heads, and conflicts without current nodes', () => {
    expect(() => new MockGitRepositoryStore(new MockWorkspaceFileStore(), [
      initialGitRepositoryFixtures[0],
      initialGitRepositoryFixtures[0],
    ])).toThrow(/duplicate/i);

    const badHead = cloneInitialGitRepositoryFixtures();
    badHead[0].branches[0].headCommit = 'missing-head';
    expect(() => new MockGitRepositoryStore(new MockWorkspaceFileStore(), badHead)).toThrow(/head/i);

    const badConflict = cloneInitialGitRepositoryFixtures();
    badConflict[0].conflictNodeIds.push('missing-node');
    expect(() => new MockGitRepositoryStore(new MockWorkspaceFileStore(), badConflict)).toThrow(/conflict/i);
  });
});

function expectAppError(operation: () => unknown, code: AppError['code']): void {
  try {
    operation();
    throw new Error('Expected operation to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
  }
}
