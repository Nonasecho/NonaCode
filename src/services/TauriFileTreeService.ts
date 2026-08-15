import { invoke } from '@tauri-apps/api/core';
import type { FileTreeService } from '../contracts/FileTreeService';
import type {
  CreateFileTreeNodeInput,
  DeleteFileTreeNodeInput,
  FileTreeMutationResult,
  FileTreeScopeInput,
  FileTreeSnapshot,
  RenameFileTreeNodeInput,
} from '../domain/fileTree';
import type {
  FileTreeCreateIpcArgs,
  FileTreeDeleteIpcArgs,
  FileTreeRenameIpcArgs,
  FileTreeScopeIpcArgs,
} from '../adapters/tauri/ipc/fileTree';
import {
  mapFileTreeMutationResultIpc,
  mapFileTreeSnapshotIpc,
} from '../adapters/tauri/mappers/fileTreeMapper';
import { fileTreeTauriCapabilities } from '../domain/fileTree';
import { AppError, type AppErrorCode } from '../shared/types';

const FILE_TREE_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'File tree operation failed',
  IPC_ERROR: 'File tree command failed',
  VALIDATION_ERROR: 'File tree input is invalid',
  NOT_FOUND: 'Requested file tree entry was not found',
  CONFLICT: 'File tree command conflicts with current workspace state',
  PERMISSION_DENIED: 'File tree command was denied by the operating system',
  IO_ERROR: 'File tree command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'File tree operation is unavailable',
  UNKNOWN_ERROR: 'File tree command failed',
};

/**
 * Code-owned labels for the backend's known validation fields. The tree scan
 * fails closed past its bounds; these give the failure an actionable label
 * without surfacing backend cause text (the redaction policy stays in force —
 * nothing else is read from the structured error).
 */
const FILE_TREE_FIELD_MESSAGES: Record<string, string> = {
  depth: 'File tree is deeper than the supported limit',
  nodeCount: 'File tree has more entries than the supported limit',
};

export class TauriFileTreeService implements FileTreeService {
  readonly capabilities = fileTreeTauriCapabilities;

  async load(input: FileTreeScopeInput): Promise<FileTreeSnapshot> {
    return this.readTree('file_tree_load', input);
  }

  async refresh(input: FileTreeScopeInput): Promise<FileTreeSnapshot> {
    return this.readTree('file_tree_refresh', input);
  }

  async create(input: CreateFileTreeNodeInput): Promise<FileTreeMutationResult> {
    requireScope(input.workspacePath);
    const args: FileTreeCreateIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        parentPath: input.parentPath,
        kind: input.kind,
        name: input.name,
      },
    };
    try {
      const response: unknown = await invoke('file_tree_create', args);
      return mapFileTreeMutationResultIpc(response);
    } catch (cause) {
      throw normalizeFileTreeError(cause);
    }
  }

  async rename(input: RenameFileTreeNodeInput): Promise<FileTreeMutationResult> {
    requireScope(input.workspacePath);
    const args: FileTreeRenameIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        path: input.path,
        name: input.name,
      },
    };
    try {
      const response: unknown = await invoke('file_tree_rename', args);
      return mapFileTreeMutationResultIpc(response);
    } catch (cause) {
      throw normalizeFileTreeError(cause);
    }
  }

  async delete(input: DeleteFileTreeNodeInput): Promise<FileTreeMutationResult> {
    requireScope(input.workspacePath);
    const args: FileTreeDeleteIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        path: input.path,
      },
    };
    try {
      const response: unknown = await invoke('file_tree_delete', args);
      return mapFileTreeMutationResultIpc(response);
    } catch (cause) {
      throw normalizeFileTreeError(cause);
    }
  }

  private async readTree(
    command: 'file_tree_load' | 'file_tree_refresh',
    input: FileTreeScopeInput,
  ): Promise<FileTreeSnapshot> {
    requireScope(input.workspacePath);
    const args: FileTreeScopeIpcArgs = { input: { workspacePath: input.workspacePath } };
    try {
      const response: unknown = await invoke(command, args);
      return mapFileTreeSnapshotIpc(response);
    } catch (cause) {
      throw normalizeFileTreeError(cause);
    }
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'File tree workspace path is required');
  }
}

function normalizeFileTreeError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  let field: string | undefined;
  try {
    const appError = AppError.fromUnknown(error, 'IPC_ERROR');
    code = appError.code;
    // Only the code-owned validation field is read; no cause text, message,
    // or other context ever reaches the caller (see the redaction policy).
    field = typeof appError.context?.field === 'string' ? appError.context.field : undefined;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  const message = field !== undefined && FILE_TREE_FIELD_MESSAGES[field] !== undefined
    ? FILE_TREE_FIELD_MESSAGES[field]
    : FILE_TREE_ERROR_MESSAGES[code];
  return new AppError(code, message);
}
