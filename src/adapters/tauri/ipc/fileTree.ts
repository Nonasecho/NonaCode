import type {
  CreateFileTreeNodeInput,
  DeleteFileTreeNodeInput,
  FileTreeMutationResult,
  FileTreeScopeInput,
  FileTreeSnapshot,
  RenameFileTreeNodeInput,
} from '../../../domain/fileTree';

export interface FileTreeNodeIpcDto {
  id: string;
  workspacePath: string;
  parentPath: string | null;
  path: string;
  name: string;
  kind: string;
  modifiedAt: string;
  sizeBytes: number | null;
  children: FileTreeNodeIpcDto[];
}

export interface FileTreeSnapshotIpcDto {
  workspacePath: string;
  separator: string;
  revision: number;
  root: FileTreeNodeIpcDto;
}

export interface FileTreeMutationResultIpcDto {
  workspacePath: string;
  snapshot: FileTreeSnapshotIpcDto;
  selectedPath: string;
}

export interface FileTreeScopeIpcArgs extends Record<string, unknown> {
  input: FileTreeScopeInput;
}

export interface FileTreeCreateIpcArgs extends Record<string, unknown> {
  input: CreateFileTreeNodeInput;
}

export interface FileTreeRenameIpcArgs extends Record<string, unknown> {
  input: RenameFileTreeNodeInput;
}

export interface FileTreeDeleteIpcArgs extends Record<string, unknown> {
  input: DeleteFileTreeNodeInput;
}

export type FileTreeSnapshotResult = FileTreeSnapshot;
export type FileTreeMutationResultResult = FileTreeMutationResult;
