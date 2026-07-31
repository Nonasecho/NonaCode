import type {
  FileTreeNode,
  FileTreeNodeKind,
  FileTreeMutationResult,
  FileTreeSnapshot,
} from '../../../domain/fileTree';
import {
  cloneFileTreeMutationResult,
  cloneFileTreeSnapshot,
  fileTreeSnapshotValidationError,
} from '../../../domain/fileTree';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectNullableNumber,
  expectNullableString,
  expectNumber,
  expectEnum,
  expectRecord,
  expectString,
} from './validation';

const FILE_TREE_NODE_KINDS = ['directory', 'file'] as const satisfies readonly FileTreeNodeKind[];
const FILE_TREE_SEPARATORS = ['/', '\\'] as const;

export function mapFileTreeSnapshotIpc(value: unknown): FileTreeSnapshot {
  return cloneFileTreeSnapshot(mapFileTreeSnapshotRaw(value));
}

export function mapFileTreeMutationResultIpc(value: unknown): FileTreeMutationResult {
  return cloneFileTreeMutationResult(mapFileTreeMutationResultRaw(value));
}

export function mapFileTreeSnapshotRaw(value: unknown): FileTreeSnapshot {
  const context = 'file tree snapshot';
  const dto = expectRecord(value, context);
  const root = mapFileTreeNode(dto.root, context);
  const snapshot: FileTreeSnapshot = {
    workspacePath: expectString(dto, 'workspacePath', context),
    separator: expectSeparator(dto, context),
    revision: expectNumber(dto, 'revision', context),
    root,
  };
  const error = fileTreeSnapshotValidationError(snapshot);
  if (error) throw invalidDomain(context, error);
  return snapshot;
}

function mapFileTreeMutationResultRaw(value: unknown): FileTreeMutationResult {
  const context = 'file tree mutation result';
  const dto = expectRecord(value, context);
  const snapshot = mapFileTreeSnapshotRaw(dto.snapshot);
  const result: FileTreeMutationResult = {
    workspacePath: expectString(dto, 'workspacePath', context),
    snapshot,
    selectedPath: expectString(dto, 'selectedPath', context),
  };
  if (result.workspacePath !== snapshot.workspacePath) {
    throw invalidDomain(context, 'File tree mutation belongs to another workspace');
  }
  if (!result.selectedPath.startsWith(result.workspacePath)) {
    throw invalidDomain(context, 'File tree mutation selected path is outside the workspace');
  }
  return result;
}

function mapFileTreeNode(value: unknown, context: string): FileTreeNode {
  const dto = expectRecord(value, context);
  const node: FileTreeNode = {
    id: expectString(dto, 'id', context),
    workspacePath: expectString(dto, 'workspacePath', context),
    parentPath: expectNullableString(dto, 'parentPath', context),
    path: expectString(dto, 'path', context),
    name: expectString(dto, 'name', context),
    kind: expectEnum(dto, 'kind', FILE_TREE_NODE_KINDS, context),
    modifiedAt: expectString(dto, 'modifiedAt', context),
    sizeBytes: expectNullableNumber(dto, 'sizeBytes', context),
    children: expectArray(dto, 'children', context).map((child, index) => (
      mapFileTreeNode(child, `${context} child ${index}`)
    )),
  };
  return node;
}

function expectSeparator(record: Record<string, unknown>, context: string): '/' | '\\' {
  const value = expectString(record, 'separator', context);
  if (!FILE_TREE_SEPARATORS.includes(value as '/' | '\\')) {
    throw invalidDomain(context, 'File tree separator is invalid');
  }
  return value as '/' | '\\';
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
