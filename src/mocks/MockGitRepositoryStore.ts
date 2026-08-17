import {
  MAX_GIT_DIFF_RENDER_BYTES,
  MAX_GIT_DIFF_RENDER_LINES,
  buildGitTextDiffHunks,
  cloneGitChange,
  cloneGitFileDiff,
  cloneGitHistorySnapshot,
  cloneGitReviewState,
  cloneScmWorkspaceSnapshot,
  compareGitChanges,
  gitChangeCounts,
  gitDiffLineCounts,
  gitFileDiffValidationError,
  gitHistorySnapshotValidationError,
  gitReviewStateValidationError,
  scmWorkspaceSnapshotValidationError,
  type GitChange,
  type GitChangeArea,
  type GitCommit,
  type GitDiffInput,
  type GitFileDiff,
  type GitHistoryInput,
  type GitHistorySnapshot,
  type GitReviewScopeInput,
  type GitReviewState,
  type ScmScopeInput,
  type ScmWorkspaceSnapshot,
  type SetGitChangeViewedInput,
} from '../domain/workspaceGit';
import { workspaceDocumentUtf8Size, type WorkspaceDocument } from '../domain/workspaceDocument';
import { AppError } from '../shared/types';
import {
  cloneGitRepositoryFixture,
  initialGitRepositoryFixtures,
  type GitBaselineOverrideFixture,
  type GitCommitChangeFixture,
  type GitCommitFixture,
  type GitFileRecordFixture,
  type GitRepositoryFixture,
} from './fixtures/gitRepositoryFixtures';
import { MockWorkspaceFileStore } from './MockWorkspaceFileStore';

interface GitChangePair {
  change: GitChange;
  before: GitFileRecordFixture | null;
  after: GitFileRecordFixture | null;
}

interface WorkingTreeProjection {
  snapshot: ScmWorkspaceSnapshot;
  pairs: Map<string, GitChangePair>;
}

interface ReviewTargetProjection {
  changeIds: string[];
  changes: GitChange[];
  pairs: Map<string, GitChangePair>;
}

export class MockGitRepositoryStore {
  private fixtures = new Map<string, GitRepositoryFixture>();
  private viewedByTarget = new Map<string, Set<string>>();
  private reviewRevisionByTarget = new Map<string, number>();

  constructor(
    private readonly workspaceStore: MockWorkspaceFileStore,
    fixtures: readonly GitRepositoryFixture[] = initialGitRepositoryFixtures,
    private readonly baselineWorkspaceStore: MockWorkspaceFileStore = new MockWorkspaceFileStore(),
  ) {
    this.reset(fixtures);
  }

  reset(fixtures: readonly GitRepositoryFixture[] = [...this.fixtures.values()]): void {
    const nextFixtures = new Map<string, GitRepositoryFixture>();
    for (const source of fixtures.length > 0 ? fixtures : initialGitRepositoryFixtures) {
      const fixture = cloneGitRepositoryFixture(source);
      if (nextFixtures.has(fixture.workspacePath)) {
        throw new Error('Duplicate Git repository fixture: ' + fixture.workspacePath);
      }
      nextFixtures.set(fixture.workspacePath, fixture);
    }
    this.fixtures = nextFixtures;
    this.viewedByTarget.clear();
    this.reviewRevisionByTarget.clear();
    this.validateFixtures();
  }

  load(input: ScmScopeInput): ScmWorkspaceSnapshot {
    const fixture = this.requireFixture(input.workspacePath);
    if (!fixture.repository) {
      const snapshot = noRepositorySnapshot(input.workspacePath);
      const error = scmWorkspaceSnapshotValidationError(snapshot, input.workspacePath, null);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneScmWorkspaceSnapshot(snapshot);
    }
    const branchName = input.branchName ?? fixture.currentBranch;
    if (!branchName || !fixture.branches.some((branch) => branch.name === branchName)) {
      throw new AppError('NOT_FOUND', 'Git branch not found: ' + String(branchName));
    }
    return cloneScmWorkspaceSnapshot(this.projectWorkingTree(fixture, branchName).snapshot);
  }

  history(input: GitHistoryInput): GitHistorySnapshot {
    const fixture = this.requireRepositoryFixture(input.workspacePath);
    if (!fixture.branches.some((branch) => branch.name === input.branchName)) {
      throw new AppError('NOT_FOUND', 'Git branch not found: ' + input.branchName);
    }
    const commits = fixture.commits
      .filter((commit) => commit.branchName === input.branchName)
      .map((commit) => this.projectCommit(commit, fixture.workspacePath))
      .sort((left, right) => right.authoredAt.localeCompare(left.authoredAt));
    const snapshot: GitHistorySnapshot = {
      workspacePath: input.workspacePath,
      branchName: input.branchName,
      commits,
      generation: commits.length,
    };
    const error = gitHistorySnapshotValidationError(snapshot, input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneGitHistorySnapshot(snapshot);
  }

  diff(input: GitDiffInput): GitFileDiff {
    const target = this.resolveReviewTarget(input);
    const pair = target.pairs.get(input.changeId);
    if (!pair) throw new AppError('NOT_FOUND', 'Git change not found: ' + input.changeId);
    const diff = projectFileDiff(input, pair);
    const error = gitFileDiffValidationError(diff, input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneGitFileDiff(diff);
  }

  review(input: GitReviewScopeInput): GitReviewState {
    const target = this.resolveReviewTarget(input);
    return cloneGitReviewState(this.projectReviewState(input, target));
  }

  setViewed(input: SetGitChangeViewedInput): GitReviewState {
    const target = this.resolveReviewTarget(input);
    if (!target.pairs.has(input.changeId)) {
      throw new AppError('NOT_FOUND', 'Git change not found: ' + input.changeId);
    }
    const key = reviewTargetKey(input);
    const viewed = new Set(this.viewedByTarget.get(key) ?? []);
    if (input.viewed) viewed.add(input.changeId);
    else viewed.delete(input.changeId);
    this.viewedByTarget.set(key, viewed);
    this.reviewRevisionByTarget.set(key, (this.reviewRevisionByTarget.get(key) ?? 1) + 1);
    return cloneGitReviewState(this.projectReviewState(input, target));
  }

  private projectWorkingTree(fixture: GitRepositoryFixture, branchName: string): WorkingTreeProjection {
    const inspectedBranch = fixture.branches.find((branch) => branch.name === branchName);
    if (!inspectedBranch || !fixture.currentBranch) {
      throw new AppError('NOT_FOUND', 'Git branch not found: ' + branchName);
    }
    const currentTree = this.workspaceStore.loadTree(fixture.workspacePath);
    const branches = fixture.branches.map((branch) => ({ ...branch, kind: 'local' as const }));
    if (branchName !== fixture.currentBranch) {
      const snapshot: ScmWorkspaceSnapshot = {
        workspacePath: fixture.workspacePath,
        repositoryState: 'clean',
        currentBranch: fixture.currentBranch,
        inspectedBranch: branchName,
        branches,
        headCommit: inspectedBranch.headCommit,
        changes: [],
        counts: gitChangeCounts([]),
        generation: currentTree.revision,
      };
      const error = scmWorkspaceSnapshotValidationError(snapshot, fixture.workspacePath, branchName);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return { snapshot, pairs: new Map() };
    }

    const head = this.baselineRecords(fixture.workspacePath, fixture.headOverrides);
    const index = this.baselineRecords(fixture.workspacePath, fixture.indexOverrides);
    const working = recordsFromDocuments(this.workspaceStore.loadDocuments(fixture.workspacePath));
    const staged = compareRecordMaps(fixture.workspacePath, head, index, 'staged');
    const unstaged = compareRecordMaps(fixture.workspacePath, index, working, 'unstaged', new Set(fixture.conflictNodeIds));
    const changes = [...staged.values(), ...unstaged.values()]
      .map((pair) => pair.change)
      .sort(compareGitChanges);
    const pairs = new Map<string, GitChangePair>();
    [...staged.values(), ...unstaged.values()].forEach((pair) => pairs.set(pair.change.id, pair));
    const snapshot: ScmWorkspaceSnapshot = {
      workspacePath: fixture.workspacePath,
      repositoryState: changes.length > 0 ? 'ready' : 'clean',
      currentBranch: fixture.currentBranch,
      inspectedBranch: branchName,
      branches,
      headCommit: inspectedBranch.headCommit,
      changes,
      counts: gitChangeCounts(changes),
      generation: currentTree.revision,
    };
    const error = scmWorkspaceSnapshotValidationError(snapshot, fixture.workspacePath, branchName);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return { snapshot, pairs };
  }

  private baselineRecords(
    workspacePath: string,
    overrides: readonly GitBaselineOverrideFixture[],
  ): Map<string, GitFileRecordFixture> {
    const records = recordsFromDocuments(this.baselineWorkspaceStore.loadDocuments(workspacePath));
    for (const override of overrides) applyBaselineOverride(records, override);
    return records;
  }

  private projectCommit(fixture: GitCommitFixture, workspacePath: string): GitCommit {
    const pairs = fixture.changes.map((change) => commitChangePair(change, workspacePath));
    const changes = pairs.map((pair) => pair.change).sort(compareGitChanges);
    const additions = changes.reduce((total, change) => total + change.additions, 0);
    const deletions = changes.reduce((total, change) => total + change.deletions, 0);
    return {
      hash: fixture.hash,
      shortHash: fixture.hash.slice(0, 7),
      parentHashes: [...fixture.parentHashes],
      branchName: fixture.branchName,
      authorName: fixture.authorName,
      authoredAt: fixture.authoredAt,
      subject: fixture.subject,
      additions,
      deletions,
      changes,
    };
  }

  private resolveReviewTarget(input: GitReviewScopeInput): ReviewTargetProjection {
    const fixture = this.requireRepositoryFixture(input.workspacePath);
    if (!fixture.branches.some((branch) => branch.name === input.branchName)) {
      throw new AppError('NOT_FOUND', 'Git branch not found: ' + input.branchName);
    }
    if (input.targetKind === 'working-tree') {
      const projection = this.projectWorkingTree(fixture, input.branchName);
      if (String(projection.snapshot.generation) !== input.targetId) {
        throw new AppError('VALIDATION_ERROR', 'Git working tree generation is stale');
      }
      return {
        changeIds: projection.snapshot.changes.map((change) => change.id),
        changes: projection.snapshot.changes.map(cloneGitChange),
        pairs: projection.pairs,
      };
    }
    const commit = fixture.commits.find((candidate) => (
      candidate.branchName === input.branchName && candidate.hash === input.targetId
    ));
    if (!commit) throw new AppError('NOT_FOUND', 'Git commit not found: ' + input.targetId);
    const pairs = new Map<string, GitChangePair>();
    const changes = commit.changes.map((change) => commitChangePair(change, fixture.workspacePath)).map((pair) => {
      pairs.set(pair.change.id, pair);
      return cloneGitChange(pair.change);
    });
    return { changeIds: [...pairs.keys()].sort(), changes, pairs };
  }

  private projectReviewState(
    input: GitReviewScopeInput,
    target: ReviewTargetProjection,
  ): GitReviewState {
    const key = reviewTargetKey(input);
    const allowed = new Set(target.changeIds);
    const viewedChangeIds = [...(this.viewedByTarget.get(key) ?? [])]
      .filter((changeId) => allowed.has(changeId))
      .sort();
    const state: GitReviewState = {
      workspacePath: input.workspacePath,
      branchName: input.branchName,
      targetKind: input.targetKind,
      targetId: input.targetId,
      changes: target.changes.map(cloneGitChange),
      viewedChangeIds,
      viewedChanges: viewedChangeIds.length,
      totalChanges: allowed.size,
      revision: this.reviewRevisionByTarget.get(key) ?? 1,
    };
    const error = gitReviewStateValidationError(state, input, target.changeIds);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return state;
  }

  private requireFixture(workspacePath: string): GitRepositoryFixture {
    const fixture = this.fixtures.get(workspacePath);
    if (!fixture) throw new AppError('NOT_FOUND', 'Git workspace not found: ' + workspacePath);
    return fixture;
  }

  private requireRepositoryFixture(workspacePath: string): GitRepositoryFixture {
    const fixture = this.requireFixture(workspacePath);
    if (!fixture.repository) throw new AppError('NOT_FOUND', 'Workspace is not a Git repository: ' + workspacePath);
    return fixture;
  }

  private validateFixtures(): void {
    for (const fixture of this.fixtures.values()) {
      if (!fixture.repository) {
        const snapshot = this.load({ workspacePath: fixture.workspacePath, branchName: null });
        const error = scmWorkspaceSnapshotValidationError(snapshot, fixture.workspacePath, null);
        if (error) throw new Error('Invalid no-repository Git fixture: ' + error);
        continue;
      }
      if (!fixture.currentBranch) throw new Error('Git repository fixture has no current branch: ' + fixture.workspacePath);
      const branchNames = new Set(fixture.branches.map((branch) => branch.name));
      if (branchNames.size !== fixture.branches.length) throw new Error('Duplicate Git branch fixture: ' + fixture.workspacePath);
      if (fixture.branches.filter((branch) => branch.current).length !== 1) {
        throw new Error('Git repository fixture requires exactly one current branch: ' + fixture.workspacePath);
      }
      if (fixture.branches.find((branch) => branch.current)?.name !== fixture.currentBranch) {
        throw new Error('Git repository fixture current branch differs from branch metadata: ' + fixture.workspacePath);
      }
      const currentNodeIds = new Set(this.workspaceStore.loadDocuments(fixture.workspacePath).map((document) => document.nodeId));
      if (fixture.conflictNodeIds.some((nodeId) => !currentNodeIds.has(nodeId))) {
        throw new Error('Git conflict fixture has no current file node: ' + fixture.workspacePath);
      }
      for (const branch of fixture.branches) {
        const head = fixture.commits.find((commit) => commit.hash === branch.headCommit && commit.branchName === branch.name);
        if (!head) throw new Error('Git branch head has no matching commit fixture: ' + branch.name);
        this.load({ workspacePath: fixture.workspacePath, branchName: branch.name });
        const history = this.history({ workspacePath: fixture.workspacePath, branchName: branch.name });
        for (const commit of history.commits) {
          for (const change of commit.changes) {
            this.diff({
              workspacePath: fixture.workspacePath,
              branchName: branch.name,
              targetKind: 'commit',
              targetId: commit.hash,
              changeId: change.id,
            });
          }
        }
      }
    }
  }
}

function noRepositorySnapshot(workspacePath: string): ScmWorkspaceSnapshot {
  return {
    workspacePath,
    repositoryState: 'no-repository',
    currentBranch: null,
    inspectedBranch: null,
    branches: [],
    headCommit: null,
    changes: [],
    counts: gitChangeCounts([]),
    generation: 0,
  };
}

function recordsFromDocuments(documents: readonly WorkspaceDocument[]): Map<string, GitFileRecordFixture> {
  return new Map(documents.map((document) => [document.nodeId, {
    nodeId: document.nodeId,
    path: document.path,
    binary: !document.editable,
    content: document.editable ? document.content : null,
    sizeBytes: document.sizeBytes,
  }]));
}

function applyBaselineOverride(
  records: Map<string, GitFileRecordFixture>,
  override: GitBaselineOverrideFixture,
): void {
  if (override.action === 'remove') {
    if (!records.delete(override.nodeId)) {
      throw new Error('Git baseline remove override has no file: ' + override.nodeId);
    }
    return;
  }
  if (override.action === 'add') {
    if (records.has(override.record.nodeId)) {
      throw new Error('Git baseline add override duplicates a file: ' + override.record.nodeId);
    }
    records.set(override.record.nodeId, { ...override.record });
    return;
  }
  const current = records.get(override.nodeId);
  if (!current) throw new Error('Git baseline upsert override has no file: ' + override.nodeId);
  const content = Object.prototype.hasOwnProperty.call(override, 'content')
    ? override.content ?? null
    : current.content;
  const binary = override.binary ?? current.binary;
  const next: GitFileRecordFixture = {
    ...current,
    path: override.path ?? current.path,
    binary,
    content: binary ? null : content,
    sizeBytes: override.sizeBytes
      ?? (binary ? current.sizeBytes : workspaceDocumentUtf8Size(content ?? '')),
  };
  records.set(override.nodeId, next);
}

function compareRecordMaps(
  workspacePath: string,
  beforeRecords: Map<string, GitFileRecordFixture>,
  afterRecords: Map<string, GitFileRecordFixture>,
  defaultArea: Extract<GitChangeArea, 'staged' | 'unstaged'>,
  conflictNodeIds: ReadonlySet<string> = new Set(),
): Map<string, GitChangePair> {
  const pairs = new Map<string, GitChangePair>();
  const nodeIds = [...new Set([...beforeRecords.keys(), ...afterRecords.keys()])].sort();
  for (const nodeId of nodeIds) {
    const before = beforeRecords.get(nodeId) ?? null;
    const after = afterRecords.get(nodeId) ?? null;
    const conflicted = conflictNodeIds.has(nodeId) && after !== null;
    if (!before && !after) continue;
    if (before && after && recordsEqual(before, after) && !conflicted) continue;

    const area: GitChangeArea = conflicted
      ? 'conflicted'
      : !before && after && defaultArea === 'unstaged'
        ? 'untracked'
        : defaultArea;
    const status = conflicted
      ? 'conflicted'
      : !before
        ? area === 'untracked' ? 'untracked' : 'added'
        : !after
          ? 'deleted'
          : before.path !== after.path
            ? 'renamed'
            : 'modified';
    const binary = before?.binary ?? after?.binary ?? false;
    const counts = binary ? { additions: 0, deletions: 0 } : textRecordCounts(before, after);
    const changePath = relPath(workspacePath, after?.path ?? before?.path ?? nodeId);
    const change: GitChange = {
      // Match the backend id scheme `<area>:<path>`, where `<path>` is
      // repository-relative (stable node id stays in `nodeId`).
      id: `${area}:${changePath}`,
      nodeId: after?.nodeId ?? before?.nodeId ?? null,
      area,
      status,
      oldPath: status === 'renamed' ? (before ? relPath(workspacePath, before.path) : null) : null,
      path: changePath,
      binary,
      ...counts,
    };
    pairs.set(change.id, { change, before, after });
  }
  return pairs;
}

/**
 * Strip the workspace prefix (and normalize separators) from a mock record's
 * absolute path so Git change paths are repository-relative — matching the real
 * backend, where `change.path` is the path relative to the repository root.
 */
function relPath(workspacePath: string, path: string): string {
  const root = workspacePath.trim().replace(/[/\\]+$/, '');
  const normalized = path.trim().replace(/\\/g, '/');
  const prefix = `${root.replace(/\\/g, '/')}/`;
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
}

function commitChangePair(fixture: GitCommitChangeFixture, workspacePath: string): GitChangePair {
  const before = fixture.beforeContent === null && fixture.beforeSizeBytes === 0 && fixture.status === 'added'
    ? null
    : {
        nodeId: fixture.nodeId ?? `history:${fixture.id}:before`,
        path: fixture.oldPath ?? fixture.path,
        binary: fixture.binary,
        content: fixture.binary ? null : fixture.beforeContent,
        sizeBytes: fixture.beforeSizeBytes,
      };
  const after = fixture.afterContent === null && fixture.afterSizeBytes === 0 && fixture.status === 'deleted'
    ? null
    : {
        nodeId: fixture.nodeId ?? `history:${fixture.id}:after`,
        path: fixture.path,
        binary: fixture.binary,
        content: fixture.binary ? null : fixture.afterContent,
        sizeBytes: fixture.afterSizeBytes,
      };
  const counts = fixture.binary ? { additions: 0, deletions: 0 } : textRecordCounts(before, after);
  const changePath = relPath(workspacePath, fixture.path);
  const change: GitChange = {
    // Match the backend id scheme `commit:<path>` (repository-relative).
    id: `commit:${changePath}`,
    nodeId: fixture.nodeId,
    area: 'commit',
    status: fixture.status,
    oldPath: fixture.status === 'renamed' && fixture.oldPath
      ? relPath(workspacePath, fixture.oldPath)
      : null,
    path: changePath,
    binary: fixture.binary,
    ...counts,
  };
  return { change, before, after };
}

function projectFileDiff(input: GitDiffInput, pair: GitChangePair): GitFileDiff {
  const beforeContent = pair.before?.content ?? '';
  const afterContent = pair.after?.content ?? '';
  const byteSize = Math.max(pair.before?.sizeBytes ?? 0, pair.after?.sizeBytes ?? 0);
  const lineCount = Math.max(countLines(beforeContent), countLines(afterContent));
  if (pair.change.binary) {
    return {
      ...diffIdentity(input, pair.change),
      binary: true,
      truncated: false,
      message: '二进制内容不支持文本差异预览。',
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }
  if (byteSize > MAX_GIT_DIFF_RENDER_BYTES || lineCount > MAX_GIT_DIFF_RENDER_LINES) {
    return {
      ...diffIdentity(input, pair.change),
      binary: false,
      truncated: true,
      message: '此差异超过 Mock 审查视图的安全渲染上限。',
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }
  const hunks = buildGitTextDiffHunks(beforeContent, afterContent);
  const counts = gitDiffLineCounts(hunks);
  return {
    ...diffIdentity(input, pair.change),
    binary: false,
    truncated: false,
    message: null,
    ...counts,
    hunks,
  };
}

function diffIdentity(input: GitDiffInput, change: GitChange) {
  return {
    workspacePath: input.workspacePath,
    branchName: input.branchName,
    targetKind: input.targetKind,
    targetId: input.targetId,
    changeId: input.changeId,
    status: change.status,
    area: change.area,
    oldPath: change.oldPath,
    path: change.path,
  };
}

function textRecordCounts(
  before: GitFileRecordFixture | null,
  after: GitFileRecordFixture | null,
): { additions: number; deletions: number } {
  const beforeContent = before?.content ?? '';
  const afterContent = after?.content ?? '';
  if (
    Math.max(before?.sizeBytes ?? 0, after?.sizeBytes ?? 0) > MAX_GIT_DIFF_RENDER_BYTES
    || Math.max(countLines(beforeContent), countLines(afterContent)) > MAX_GIT_DIFF_RENDER_LINES
  ) {
    return { additions: 0, deletions: 0 };
  }
  return gitDiffLineCounts(buildGitTextDiffHunks(beforeContent, afterContent));
}

function recordsEqual(left: GitFileRecordFixture, right: GitFileRecordFixture): boolean {
  return left.path === right.path
    && left.binary === right.binary
    && left.content === right.content
    && left.sizeBytes === right.sizeBytes;
}

function countLines(content: string): number {
  if (content.length === 0) return 0;
  let count = 1;
  for (const character of content) if (character === '\n') count += 1;
  return count;
}

function reviewTargetKey(input: GitReviewScopeInput): string {
  return [input.workspacePath, input.branchName, input.targetKind, input.targetId].join('\u0000');
}
