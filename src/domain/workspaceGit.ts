export type GitRepositoryState = 'ready' | 'clean' | 'no-repository';
export type GitChangeArea = 'staged' | 'unstaged' | 'untracked' | 'conflicted' | 'commit';
export type GitChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';
export type GitReviewTargetKind = 'working-tree' | 'commit';
export type GitDiffLineKind = 'context' | 'addition' | 'deletion';

export interface ScmCapabilities {
  source: 'mock-scenario' | 'tauri-git';
  access: 'read-only' | 'read-write';
  persistence: 'memory' | 'filesystem';
}

export const tauriScmCapabilities: ScmCapabilities = {
  source: 'tauri-git',
  access: 'read-write',
  persistence: 'filesystem',
};

export interface GitReviewCapabilities {
  source: 'mock-scenario' | 'tauri-git';
  reviewState: 'memory';
  comments: 'deferred';
}

export const tauriGitReviewCapabilities: GitReviewCapabilities = {
  source: 'tauri-git',
  reviewState: 'memory',
  comments: 'deferred',
};

export interface GitBranch {
  name: string;
  /** `local` for a `refs/heads/*` branch, `remote` for a `refs/remotes/*` one. */
  kind: 'local' | 'remote';
  current: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  headCommit: string;
}

export interface GitChange {
  id: string;
  nodeId: string | null;
  area: GitChangeArea;
  status: GitChangeStatus;
  oldPath: string | null;
  path: string;
  binary: boolean;
  additions: number;
  deletions: number;
}

export interface GitChangeCounts {
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  total: number;
}

export interface ScmWorkspaceSnapshot {
  workspacePath: string;
  repositoryState: GitRepositoryState;
  currentBranch: string | null;
  inspectedBranch: string | null;
  branches: GitBranch[];
  headCommit: string | null;
  changes: GitChange[];
  counts: GitChangeCounts;
  generation: number;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  parentHashes: string[];
  branchName: string;
  authorName: string;
  authoredAt: string;
  subject: string;
  additions: number;
  deletions: number;
  changes: GitChange[];
}

export interface GitHistorySnapshot {
  workspacePath: string;
  branchName: string;
  commits: GitCommit[];
  generation: number;
}

export interface GitDiffLine {
  kind: GitDiffLineKind;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface GitDiffHunk {
  header: string;
  lines: GitDiffLine[];
}

export interface GitFileDiff {
  workspacePath: string;
  branchName: string;
  targetKind: GitReviewTargetKind;
  targetId: string;
  changeId: string;
  status: GitChangeStatus;
  area: GitChangeArea;
  oldPath: string | null;
  path: string;
  binary: boolean;
  truncated: boolean;
  message: string | null;
  additions: number;
  deletions: number;
  hunks: GitDiffHunk[];
}

export interface GitReviewState {
  workspacePath: string;
  branchName: string;
  targetKind: GitReviewTargetKind;
  targetId: string;
  changes: GitChange[];
  viewedChangeIds: string[];
  viewedChanges: number;
  totalChanges: number;
  revision: number;
}

export interface ScmScopeInput {
  workspacePath: string;
  branchName: string | null;
}

export interface GitHistoryInput {
  workspacePath: string;
  branchName: string;
}

export interface GitReviewScopeInput {
  workspacePath: string;
  branchName: string;
  targetKind: GitReviewTargetKind;
  targetId: string;
}

export interface GitDiffInput extends GitReviewScopeInput {
  changeId: string;
}

export interface SetGitChangeViewedInput extends GitReviewScopeInput {
  changeId: string;
  viewed: boolean;
}

export interface DiscardGitChangeInput {
  workspacePath: string;
  branchName: string;
  targetId: string;
  changeId: string;
}

export interface GitChangePresentation {
  /** i18n key of the human label (translate with `t`). */
  labelKey: string;
  code: string;
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'violet' | 'slate';
}

export interface GitStatePresentation {
  /** i18n key of the human label (translate with `t`). */
  labelKey: string;
  /** i18n key of the description (translate with `t`). */
  descriptionKey: string;
  tone: 'emerald' | 'sky' | 'amber' | 'slate';
}

export const MAX_GIT_DIFF_RENDER_BYTES = 262_144;
export const MAX_GIT_DIFF_RENDER_LINES = 10_000;

const GIT_STATUS_PRESENTATIONS: Record<GitChangeStatus, GitChangePresentation> = {
  added: { labelKey: 'git.status.added', code: 'A', tone: 'emerald' },
  modified: { labelKey: 'git.status.modified', code: 'M', tone: 'sky' },
  deleted: { labelKey: 'git.status.deleted', code: 'D', tone: 'rose' },
  renamed: { labelKey: 'git.status.renamed', code: 'R', tone: 'violet' },
  untracked: { labelKey: 'git.status.untracked', code: 'U', tone: 'amber' },
  conflicted: { labelKey: 'git.status.conflicted', code: 'C', tone: 'rose' },
};

const GIT_AREA_PRESENTATIONS: Record<GitChangeArea, GitChangePresentation> = {
  staged: { labelKey: 'git.area.staged', code: 'S', tone: 'emerald' },
  unstaged: { labelKey: 'git.area.unstaged', code: 'W', tone: 'sky' },
  untracked: { labelKey: 'git.area.untracked', code: 'U', tone: 'amber' },
  conflicted: { labelKey: 'git.area.conflicted', code: 'C', tone: 'rose' },
  commit: { labelKey: 'git.area.commit', code: 'H', tone: 'slate' },
};

const GIT_AREA_ORDER: readonly GitChangeArea[] = [
  'staged',
  'unstaged',
  'untracked',
  'conflicted',
  'commit',
];

const GIT_WORKING_TREE_AREAS: readonly GitChangeArea[] = [
  'staged',
  'unstaged',
  'untracked',
  'conflicted',
];

const GIT_REPOSITORY_PRESENTATIONS: Record<GitRepositoryState, GitStatePresentation> = {
  ready: {
    labelKey: 'git.repoState.readyLabel',
    descriptionKey: 'git.repoState.readyDescription',
    tone: 'sky',
  },
  clean: {
    labelKey: 'git.repoState.cleanLabel',
    descriptionKey: 'git.repoState.cleanDescription',
    tone: 'emerald',
  },
  'no-repository': {
    labelKey: 'git.repoState.noRepositoryLabel',
    descriptionKey: 'git.repoState.noRepositoryDescription',
    tone: 'slate',
  },
};

const GIT_TARGET_PRESENTATIONS: Record<GitReviewTargetKind, GitStatePresentation> = {
  'working-tree': {
    labelKey: 'git.target.workingTreeLabel',
    descriptionKey: 'git.target.workingTreeDescription',
    tone: 'sky',
  },
  commit: {
    labelKey: 'git.target.commitLabel',
    descriptionKey: 'git.target.commitDescription',
    tone: 'amber',
  },
};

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
export interface GitRemoteOpInput {
  workspacePath: string;
  branchName: string | null;
}

/** Build a remote-operation input scoped to a workspace + branch. */
export function gitRemoteOpInput(
  workspacePath: string,
  branchName: string | null,
): GitRemoteOpInput {
  return { workspacePath, branchName };
}

/** Result of a remote operation: git's own output plus its exit outcome. */
export interface GitRemoteOpResult {
  /**
   * Whether the git command exited successfully. Failed pulls/pushes (auth,
   * non-fast-forward, missing upstream, …) are normal outcomes reported here
   * with git's output, not through the error channel.
   */
  success: boolean;
  message: string;
}

/** Clone a remote-operation result defensively. */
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

export interface GitChangeDisplayPath {
  /** File name without its directory (last path segment). */
  basename: string;
  /** Path relative to the repository root (empty when the file sits at the root). */
  relativeDir: string;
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

export function buildGitTextDiffHunks(
  oldContent: string,
  newContent: string,
  contextLines = 3,
): GitDiffHunk[] {
  if (oldContent === newContent) return [];
  const oldLines = splitGitLines(oldContent);
  const newLines = splitGitLines(newContent);
  const context = Math.max(0, Math.floor(contextLines));
  const steps = diffSteps(oldLines, newLines);
  return stepsToHunks(steps, context);
}

interface DiffStep {
  kind: 'eq' | 'del' | 'ins';
  oldNum: number;
  newNum: number;
  text: string;
}

/**
 * Forward windowed line diff. Returns one step per emitted line: `eq` (line
 * present in both), `del` (present only before), or `ins` (present only
 * after). Not globally minimal: it anchors to the nearest upcoming matching
 * line within a bounded window, so well-separated edits stay separate.
 */
function diffSteps(oldLines: readonly string[], newLines: readonly string[]): DiffStep[] {
  const WINDOW = 64;
  const steps: DiffStep[] = [];
  let i = 0;
  let j = 0;
  let oldNum = 1;
  let newNum = 1;
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      steps.push({ kind: 'eq', oldNum, newNum, text: oldLines[i] });
      i += 1;
      j += 1;
      oldNum += 1;
      newNum += 1;
      continue;
    }
    let match: { di: number; dj: number } | null = null;
    outer: for (let dj = 0; dj < WINDOW && j + dj < newLines.length; dj += 1) {
      for (let di = 0; di < WINDOW && i + di < oldLines.length; di += 1) {
        if (oldLines[i + di] === newLines[j + dj]) {
          match = { di, dj };
          break outer;
        }
      }
    }
    if (match) {
      for (let k = 0; k < match.di; k += 1) {
        steps.push({ kind: 'del', oldNum, newNum: 0, text: oldLines[i] });
        i += 1;
        oldNum += 1;
      }
      for (let k = 0; k < match.dj; k += 1) {
        steps.push({ kind: 'ins', oldNum: 0, newNum, text: newLines[j] });
        j += 1;
        newNum += 1;
      }
      continue;
    }
    steps.push({ kind: 'del', oldNum, newNum: 0, text: oldLines[i] });
    i += 1;
    oldNum += 1;
  }
  while (i < oldLines.length) {
    steps.push({ kind: 'del', oldNum, newNum: 0, text: oldLines[i] });
    i += 1;
    oldNum += 1;
  }
  while (j < newLines.length) {
    steps.push({ kind: 'ins', oldNum: 0, newNum, text: newLines[j] });
    j += 1;
    newNum += 1;
  }
  return steps;
}

/**
 * Group diff steps into hunks: adjacent changed steps separated by at most
 * `2 * context` unchanged lines merge into one hunk; a larger gap splits into
 * a new hunk. Each hunk carries `context` unchanged lines on both ends.
 */
function stepsToHunks(steps: readonly DiffStep[], context: number): GitDiffHunk[] {
  const changed: number[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    if (steps[index].kind !== 'eq') changed.push(index);
  }
  if (changed.length === 0) return [];

  const clusters: number[][] = [];
  let current: number[] = [changed[0]];
  for (let index = 1; index < changed.length; index += 1) {
    const gap = changed[index] - changed[index - 1] - 1;
    if (gap <= 2 * context) {
      current.push(changed[index]);
    } else {
      clusters.push(current);
      current = [changed[index]];
    }
  }
  clusters.push(current);

  const hunks: GitDiffHunk[] = [];
  for (const cluster of clusters) {
    const start = Math.max(0, cluster[0] - context);
    const end = Math.min(steps.length - 1, cluster[cluster.length - 1] + context);
    const lines: GitDiffLine[] = [];
    let oldStart = 0;
    let newStart = 0;
    let oldCount = 0;
    let newCount = 0;
    for (let index = start; index <= end; index += 1) {
      const step = steps[index];
      if (step.kind === 'eq') {
        lines.push({ kind: 'context', oldLine: step.oldNum, newLine: step.newNum, text: step.text });
        if (oldStart === 0) oldStart = step.oldNum;
        if (newStart === 0) newStart = step.newNum;
        oldCount += 1;
        newCount += 1;
      } else if (step.kind === 'del') {
        lines.push({ kind: 'deletion', oldLine: step.oldNum, newLine: null, text: step.text });
        if (oldStart === 0) oldStart = step.oldNum;
        oldCount += 1;
      } else {
        lines.push({ kind: 'addition', oldLine: null, newLine: step.newNum, text: step.text });
        if (newStart === 0) newStart = step.newNum;
        newCount += 1;
      }
    }
    hunks.push({ header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, lines });
  }
  return hunks;
}

export function gitDiffLineCounts(hunks: readonly GitDiffHunk[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'addition') additions += 1;
      if (line.kind === 'deletion') deletions += 1;
    }
  }
  return { additions, deletions };
}

function gitBranchValidationError(branch: GitBranch): string | null {
  if (!canonicalText(branch.name) || !canonicalText(branch.headCommit)) return 'Git branch name and head commit are required';
  if (branch.upstream !== null && !canonicalText(branch.upstream)) return 'Git branch upstream is invalid';
  if (!Number.isInteger(branch.ahead) || branch.ahead < 0 || !Number.isInteger(branch.behind) || branch.behind < 0) {
    return 'Git branch ahead/behind counts must be non-negative integers';
  }
  return null;
}

function gitCommitValidationError(commit: GitCommit, expectedBranchName: string): string | null {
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

function countsValidationError(changes: readonly GitChange[], counts: GitChangeCounts): string | null {
  const expected = gitChangeCounts(changes);
  return expected.staged === counts.staged
    && expected.unstaged === counts.unstaged
    && expected.untracked === counts.untracked
    && expected.conflicted === counts.conflicted
    && expected.total === counts.total
    ? null
    : 'SCM change counts do not match its changes';
}

function canonicalText(value: string): boolean {
  return value.length > 0 && value === value.trim();
}

function positiveLine(value: number | null): boolean {
  return value !== null && Number.isInteger(value) && value > 0;
}

function splitGitLines(content: string): string[] {
  return content.length === 0 ? [] : content.split('\n');
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
