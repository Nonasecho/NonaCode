import type {
  GitBranch,
  GitChange,
  GitChangeArea,
  GitChangeCounts,
  GitChangeStatus,
  GitCommit,
  GitHistorySnapshot,
  GitRemoteOpResult,
  GitRepositoryState,
  ScmWorkspaceSnapshot,
} from '../../../domain/workspaceGit';
import {
  cloneGitHistorySnapshot,
  cloneScmWorkspaceSnapshot,
  gitHistoryInput,
  gitHistorySnapshotValidationError,
  scmWorkspaceSnapshotValidationError,
} from '../../../domain/workspaceGit';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectString,
} from './validation';

const SCM_REPOSITORY_STATES = ['ready', 'clean', 'no-repository'] as const satisfies readonly GitRepositoryState[];
const SCM_WORKING_TREE_AREAS = ['staged', 'unstaged', 'untracked', 'conflicted'] as const satisfies readonly GitChangeArea[];
const SCM_CHANGE_STATUSES = ['added', 'modified', 'deleted', 'renamed', 'untracked', 'conflicted'] as const satisfies readonly GitChangeStatus[];
const SCM_BRANCH_KINDS = ['local', 'remote'] as const satisfies readonly GitBranch['kind'][];

export function mapScmWorkspaceSnapshotIpc(value: unknown): ScmWorkspaceSnapshot {
  return cloneScmWorkspaceSnapshot(mapScmWorkspaceSnapshotRaw(value));
}

export function mapGitHistorySnapshotIpc(value: unknown): GitHistorySnapshot {
  return cloneGitHistorySnapshot(mapGitHistorySnapshotRaw(value));
}

export function mapScmWorkspaceSnapshotRaw(value: unknown): ScmWorkspaceSnapshot {
  const context = 'SCM workspace snapshot';
  const dto = expectRecord(value, context);
  const counts = mapGitChangeCounts(dto.counts, context);
  const snapshot: ScmWorkspaceSnapshot = {
    workspacePath: expectString(dto, 'workspacePath', context),
    repositoryState: expectEnum(dto, 'repositoryState', SCM_REPOSITORY_STATES, context),
    currentBranch: expectNullableString(dto, 'currentBranch', context),
    inspectedBranch: expectNullableString(dto, 'inspectedBranch', context),
    branches: expectArray(dto, 'branches', context).map((branch, index) => (
      mapGitBranch(branch, `${context} branch ${index}`)
    )),
    headCommit: expectNullableString(dto, 'headCommit', context),
    changes: expectArray(dto, 'changes', context).map((change, index) => (
      mapGitChange(change, `${context} change ${index}`)
    )),
    counts,
    generation: expectNumber(dto, 'generation', context),
  };
  const error = scmWorkspaceSnapshotValidationError(snapshot);
  if (error) throw invalidDomain(context, error);
  return snapshot;
}

function mapGitHistorySnapshotRaw(value: unknown): GitHistorySnapshot {
  const context = 'Git history snapshot';
  const dto = expectRecord(value, context);
  const snapshot: GitHistorySnapshot = {
    workspacePath: expectString(dto, 'workspacePath', context),
    branchName: expectString(dto, 'branchName', context),
    commits: expectArray(dto, 'commits', context).map((commit, index) => (
      mapGitCommit(commit, `${context} commit ${index}`)
    )),
    generation: expectNumber(dto, 'generation', context),
  };
  // The history validator cross-checks scope against the request input. The
  // mapper only has the returned snapshot, so it rebuilds the input from the
  // snapshot's own scope fields — exactly the invariant the validator enforces.
  const error = gitHistorySnapshotValidationError(
    snapshot,
    gitHistoryInput(snapshot.workspacePath, snapshot.branchName),
  );
  if (error) throw invalidDomain(context, error);
  return snapshot;
}

function mapGitBranch(value: unknown, context: string): GitBranch {
  const dto = expectRecord(value, context);
  return {
    name: expectString(dto, 'name', context),
    kind: expectEnum(dto, 'kind', SCM_BRANCH_KINDS, context),
    current: expectBoolean(dto, 'current', context),
    upstream: expectNullableString(dto, 'upstream', context),
    ahead: expectNumber(dto, 'ahead', context),
    behind: expectNumber(dto, 'behind', context),
    headCommit: expectString(dto, 'headCommit', context),
  };
}

function mapGitChange(value: unknown, context: string): GitChange {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    nodeId: expectNullableString(dto, 'nodeId', context),
    area: expectEnum(dto, 'area', SCM_WORKING_TREE_AREAS, context),
    status: expectEnum(dto, 'status', SCM_CHANGE_STATUSES, context),
    oldPath: expectNullableString(dto, 'oldPath', context),
    path: expectString(dto, 'path', context),
    binary: expectBoolean(dto, 'binary', context),
    additions: expectNumber(dto, 'additions', context),
    deletions: expectNumber(dto, 'deletions', context),
  };
}

function mapGitCommit(value: unknown, context: string): GitCommit {
  const dto = expectRecord(value, context);
  return {
    hash: expectString(dto, 'hash', context),
    shortHash: expectString(dto, 'shortHash', context),
    parentHashes: expectArray(dto, 'parentHashes', context).map((parent, index) => (
      expectStringElement(parent, `${context} parentHashes ${index}`)
    )),
    branchName: expectString(dto, 'branchName', context),
    authorName: expectString(dto, 'authorName', context),
    authoredAt: expectString(dto, 'authoredAt', context),
    subject: expectString(dto, 'subject', context),
    additions: expectNumber(dto, 'additions', context),
    deletions: expectNumber(dto, 'deletions', context),
    // The wire DTO models per-file areas with the four working-tree values,
    // but the domain invariant requires every commit-owned change to report
    // area='commit'. Force the domain value so the validator and downstream
    // consumers see a consistent history shape regardless of backend detail.
    changes: expectArray(dto, 'changes', context).map((change, index) => (
      mapCommitChange(change, `${context} change ${index}`)
    )),
  };
}

function mapCommitChange(value: unknown, context: string): GitChange {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    nodeId: expectNullableString(dto, 'nodeId', context),
    area: 'commit',
    status: expectEnum(dto, 'status', SCM_CHANGE_STATUSES, context),
    oldPath: expectNullableString(dto, 'oldPath', context),
    path: expectString(dto, 'path', context),
    binary: expectBoolean(dto, 'binary', context),
    additions: expectNumber(dto, 'additions', context),
    deletions: expectNumber(dto, 'deletions', context),
  };
}

function mapGitChangeCounts(value: unknown, context: string): GitChangeCounts {
  const countsContext = `${context} counts`;
  const dto = expectRecord(value, countsContext);
  return {
    staged: expectNumber(dto, 'staged', countsContext),
    unstaged: expectNumber(dto, 'unstaged', countsContext),
    untracked: expectNumber(dto, 'untracked', countsContext),
    conflicted: expectNumber(dto, 'conflicted', countsContext),
    total: expectNumber(dto, 'total', countsContext),
  };
}

function expectStringElement(value: unknown, context: string): string {
  if (typeof value !== 'string') {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: element must be a string`, { context });
  }
  return value;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}

/** Map the IPC result of a remote git op (`pull` / `push`). */
export function mapGitRemoteOpResultIpc(value: unknown): GitRemoteOpResult {
  const context = 'Git remote op result';
  const dto = expectRecord(value, context);
  return {
    success: expectBoolean(dto, 'success', context),
    message: expectString(dto, 'message', context),
  };
}
