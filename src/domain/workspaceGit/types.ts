/**
 * The workspace git vocabulary: repository/change/area unions, the snapshots they build and the constants those unions derive from.
 *
 * Part of the split of the former 936-line `domain/workspaceGit.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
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

export const GIT_STATUS_PRESENTATIONS: Record<GitChangeStatus, GitChangePresentation> = {
  added: { labelKey: 'git.status.added', code: 'A', tone: 'emerald' },
  modified: { labelKey: 'git.status.modified', code: 'M', tone: 'sky' },
  deleted: { labelKey: 'git.status.deleted', code: 'D', tone: 'rose' },
  renamed: { labelKey: 'git.status.renamed', code: 'R', tone: 'violet' },
  untracked: { labelKey: 'git.status.untracked', code: 'U', tone: 'amber' },
  conflicted: { labelKey: 'git.status.conflicted', code: 'C', tone: 'rose' },
};

export const GIT_AREA_PRESENTATIONS: Record<GitChangeArea, GitChangePresentation> = {
  staged: { labelKey: 'git.area.staged', code: 'S', tone: 'emerald' },
  unstaged: { labelKey: 'git.area.unstaged', code: 'W', tone: 'sky' },
  untracked: { labelKey: 'git.area.untracked', code: 'U', tone: 'amber' },
  conflicted: { labelKey: 'git.area.conflicted', code: 'C', tone: 'rose' },
  commit: { labelKey: 'git.area.commit', code: 'H', tone: 'slate' },
};

export const GIT_AREA_ORDER: readonly GitChangeArea[] = [
  'staged',
  'unstaged',
  'untracked',
  'conflicted',
  'commit',
];

export const GIT_WORKING_TREE_AREAS: readonly GitChangeArea[] = [
  'staged',
  'unstaged',
  'untracked',
  'conflicted',
];

export const GIT_REPOSITORY_PRESENTATIONS: Record<GitRepositoryState, GitStatePresentation> = {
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

export const GIT_TARGET_PRESENTATIONS: Record<GitReviewTargetKind, GitStatePresentation> = {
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

export interface GitRemoteOpInput {
  workspacePath: string;
  branchName: string | null;
}

/** Build a remote-operation input scoped to a workspace + branch. */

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

export interface GitChangeDisplayPath {
  /** File name without its directory (last path segment). */
  basename: string;
  /** Path relative to the repository root (empty when the file sits at the root). */
  relativeDir: string;
}

export interface DiffStep {
  kind: 'eq' | 'del' | 'ins';
  oldNum: number;
  newNum: number;
  text: string;
}
