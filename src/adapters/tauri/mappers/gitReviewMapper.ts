import type {
  GitChange,
  GitChangeArea,
  GitChangeStatus,
  GitDiffHunk,
  GitDiffInput,
  GitDiffLine,
  GitDiffLineKind,
  GitFileDiff,
  GitReviewScopeInput,
  GitReviewState,
  GitReviewTargetKind,
} from '../../../domain/workspaceGit';
import {
  cloneGitFileDiff,
  cloneGitReviewState,
  gitFileDiffValidationError,
  gitReviewStateValidationError,
} from '../../../domain/workspaceGit';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableNumber,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectString,
} from './validation';

const GIT_REVIEW_TARGET_KINDS = ['working-tree', 'commit'] as const satisfies readonly GitReviewTargetKind[];
const GIT_DIFF_LINE_KINDS = ['context', 'addition', 'deletion'] as const satisfies readonly GitDiffLineKind[];
const GIT_REVIEW_STATUSES = [
  'added',
  'modified',
  'deleted',
  'renamed',
  'untracked',
  'conflicted',
] as const satisfies readonly GitChangeStatus[];
const GIT_REVIEW_AREAS = [
  'staged',
  'unstaged',
  'untracked',
  'conflicted',
  'commit',
] as const satisfies readonly GitChangeArea[];

export function mapGitFileDiffIpc(value: unknown, input: GitDiffInput): GitFileDiff {
  return cloneGitFileDiff(mapGitFileDiffRaw(value, input));
}

export function mapGitReviewStateIpc(value: unknown, input: GitReviewScopeInput): GitReviewState {
  return cloneGitReviewState(mapGitReviewStateRaw(value, input));
}

function mapGitFileDiffRaw(value: unknown, input: GitDiffInput): GitFileDiff {
  const context = 'Git file diff';
  const dto = expectRecord(value, context);
  const diff: GitFileDiff = {
    workspacePath: expectString(dto, 'workspacePath', context),
    branchName: expectString(dto, 'branchName', context),
    targetKind: expectEnum(dto, 'targetKind', GIT_REVIEW_TARGET_KINDS, context),
    targetId: expectString(dto, 'targetId', context),
    changeId: expectString(dto, 'changeId', context),
    status: expectEnum(dto, 'status', GIT_REVIEW_STATUSES, context),
    area: expectEnum(dto, 'area', GIT_REVIEW_AREAS, context),
    oldPath: expectNullableString(dto, 'oldPath', context),
    path: expectString(dto, 'path', context),
    binary: expectBoolean(dto, 'binary', context),
    truncated: expectBoolean(dto, 'truncated', context),
    message: expectNullableString(dto, 'message', context),
    additions: expectNumber(dto, 'additions', context),
    deletions: expectNumber(dto, 'deletions', context),
    hunks: expectArray(dto, 'hunks', context).map((hunk, index) => (
      mapGitDiffHunk(hunk, `${context} hunk ${index}`)
    )),
  };
  const error = gitFileDiffValidationError(diff, input);
  if (error) throw invalidDomain(context, error);
  return diff;
}

function mapGitReviewStateRaw(value: unknown, input: GitReviewScopeInput): GitReviewState {
  const context = 'Git review state';
  const dto = expectRecord(value, context);
  const state: GitReviewState = {
    workspacePath: expectString(dto, 'workspacePath', context),
    branchName: expectString(dto, 'branchName', context),
    targetKind: expectEnum(dto, 'targetKind', GIT_REVIEW_TARGET_KINDS, context),
    targetId: expectString(dto, 'targetId', context),
    changes: expectArray(dto, 'changes', context).map((change, index) => (
      mapGitReviewChange(change, `${context} change ${index}`)
    )),
    viewedChangeIds: expectArray(dto, 'viewedChangeIds', context).map((id, index) => (
      expectStringElement(id, `${context} viewedChangeIds ${index}`)
    )),
    viewedChanges: expectNumber(dto, 'viewedChanges', context),
    totalChanges: expectNumber(dto, 'totalChanges', context),
    revision: expectNumber(dto, 'revision', context),
  };
  // The validator's optional expectedChangeIds cross-check is omitted here: the
  // mapper only has the scope request, not the backend's authoritative change
  // list, so the totalChanges invariant is enforced by the Rust review store.
  const error = gitReviewStateValidationError(state, input);
  if (error) throw invalidDomain(context, error);
  return state;
}

function mapGitReviewChange(value: unknown, context: string): GitChange {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    nodeId: expectNullableString(dto, 'nodeId', context),
    area: expectEnum(dto, 'area', GIT_REVIEW_AREAS, context),
    status: expectEnum(dto, 'status', GIT_REVIEW_STATUSES, context),
    oldPath: expectNullableString(dto, 'oldPath', context),
    path: expectString(dto, 'path', context),
    binary: expectBoolean(dto, 'binary', context),
    additions: expectNumber(dto, 'additions', context),
    deletions: expectNumber(dto, 'deletions', context),
  };
}

function mapGitDiffHunk(value: unknown, context: string): GitDiffHunk {
  const dto = expectRecord(value, context);
  return {
    header: expectString(dto, 'header', context),
    lines: expectArray(dto, 'lines', context).map((line, index) => (
      mapGitDiffLine(line, `${context} line ${index}`)
    )),
  };
}

function mapGitDiffLine(value: unknown, context: string): GitDiffLine {
  const dto = expectRecord(value, context);
  return {
    kind: expectEnum(dto, 'kind', GIT_DIFF_LINE_KINDS, context),
    oldLine: expectNullableNumber(dto, 'oldLine', context),
    newLine: expectNullableNumber(dto, 'newLine', context),
    text: expectString(dto, 'text', context),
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
