import type {
  GitChangeArea,
  GitChangeStatus,
  GitDiffInput,
  GitDiffLineKind,
  GitReviewScopeInput,
  GitReviewTargetKind,
  SetGitChangeViewedInput,
} from '../../../domain/workspaceGit';

export type GitReviewTargetKindIpcDto = GitReviewTargetKind;
export type GitDiffLineKindIpcDto = GitDiffLineKind;
export type GitReviewChangeStatusIpcDto = GitChangeStatus;
export type GitReviewChangeAreaIpcDto = GitChangeArea;

export interface GitDiffLineIpcDto {
  kind: GitDiffLineKindIpcDto;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface GitDiffHunkIpcDto {
  header: string;
  lines: GitDiffLineIpcDto[];
}

export interface GitFileDiffIpcDto {
  workspacePath: string;
  branchName: string;
  targetKind: GitReviewTargetKindIpcDto;
  targetId: string;
  changeId: string;
  status: GitReviewChangeStatusIpcDto;
  area: GitReviewChangeAreaIpcDto;
  oldPath: string | null;
  path: string;
  binary: boolean;
  truncated: boolean;
  message: string | null;
  additions: number;
  deletions: number;
  hunks: GitDiffHunkIpcDto[];
}

export interface GitReviewStateIpcDto {
  workspacePath: string;
  branchName: string;
  targetKind: GitReviewTargetKindIpcDto;
  targetId: string;
  changes: GitChangeIpcDto[];
  viewedChangeIds: string[];
  viewedChanges: number;
  totalChanges: number;
  revision: number;
}

export interface GitChangeIpcDto {
  id: string;
  nodeId: string | null;
  area: GitReviewChangeAreaIpcDto;
  status: GitReviewChangeStatusIpcDto;
  oldPath: string | null;
  path: string;
  binary: boolean;
  additions: number;
  deletions: number;
}

export interface GitReviewScopeIpcArgs extends Record<string, unknown> {
  input: GitReviewScopeInput;
}

export interface GitDiffIpcArgs extends Record<string, unknown> {
  input: GitDiffInput;
}

export interface SetGitChangeViewedIpcArgs extends Record<string, unknown> {
  input: SetGitChangeViewedInput;
}
