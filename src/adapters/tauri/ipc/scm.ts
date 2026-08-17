import type {
  DiscardGitChangeInput,
  GitChangeArea,
  GitChangeStatus,
  GitHistoryInput,
  GitRepositoryState,
  ScmScopeInput,
} from '../../../domain/workspaceGit';

export type ScmRepositoryStateIpcDto = GitRepositoryState;
export type ScmChangeAreaIpcDto = GitChangeArea;
export type ScmChangeStatusIpcDto = GitChangeStatus;

export interface GitBranchIpcDto {
  name: string;
  kind: 'local' | 'remote';
  current: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  headCommit: string;
}

export interface GitChangeIpcDto {
  id: string;
  nodeId: string | null;
  area: ScmChangeAreaIpcDto;
  status: ScmChangeStatusIpcDto;
  oldPath: string | null;
  path: string;
  binary: boolean;
  additions: number;
  deletions: number;
}

export interface GitChangeCountsIpcDto {
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  total: number;
}

export interface ScmWorkspaceSnapshotIpcDto {
  workspacePath: string;
  repositoryState: ScmRepositoryStateIpcDto;
  currentBranch: string | null;
  inspectedBranch: string | null;
  branches: GitBranchIpcDto[];
  headCommit: string | null;
  changes: GitChangeIpcDto[];
  counts: GitChangeCountsIpcDto;
  generation: number;
}

export interface GitCommitIpcDto {
  hash: string;
  shortHash: string;
  parentHashes: string[];
  branchName: string;
  authorName: string;
  authoredAt: string;
  subject: string;
  additions: number;
  deletions: number;
  changes: GitChangeIpcDto[];
}

export interface GitHistorySnapshotIpcDto {
  workspacePath: string;
  branchName: string;
  commits: GitCommitIpcDto[];
  generation: number;
}

export interface ScmLoadIpcArgs extends Record<string, unknown> {
  input: ScmScopeInput;
}

export interface GitHistoryIpcArgs extends Record<string, unknown> {
  input: GitHistoryInput;
}

export interface DiscardGitChangeIpcArgs extends Record<string, unknown> {
  input: DiscardGitChangeInput;
}

export interface GitRemoteOpInputIpcDto {
  workspacePath: string;
  branchName: string | null;
}

export interface GitRemoteOpResultIpcDto {
  success: boolean;
  message: string;
}

export interface GitRemoteOpIpcArgs extends Record<string, unknown> {
  input: GitRemoteOpInputIpcDto;
}
