import { invoke } from '@tauri-apps/api/core';
import type { WorkspaceDocumentService } from '../contracts/WorkspaceDocumentService';
import type {
  SaveWorkspaceDocumentInput,
  SaveWorkspaceDocumentResult,
  WorkspaceDocument,
  WorkspaceDocumentScopeInput,
} from '../domain/workspaceDocument';
import type {
  WorkspaceDocumentSaveIpcArgs,
  WorkspaceDocumentScopeIpcArgs,
} from '../adapters/tauri/ipc/workspaceDocument';
import {
  mapSaveWorkspaceDocumentResultIpc,
  mapWorkspaceDocumentIpc,
} from '../adapters/tauri/mappers/workspaceDocumentMapper';
import { workspaceDocumentTauriCapabilities } from '../domain/workspaceDocument';
import { AppError, type AppErrorCode } from '../shared/types';

const WORKSPACE_DOCUMENT_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Workspace document operation failed',
  IPC_ERROR: 'Workspace document command failed',
  VALIDATION_ERROR: 'Workspace document input is invalid',
  NOT_FOUND: 'Requested workspace document was not found',
  CONFLICT: 'Workspace document command conflicts with current workspace state',
  PERMISSION_DENIED: 'Workspace document command was denied by the operating system',
  IO_ERROR: 'Workspace document command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Workspace document operation is unavailable',
  UNKNOWN_ERROR: 'Workspace document command failed',
};

export class TauriWorkspaceDocumentService implements WorkspaceDocumentService {
  readonly capabilities = workspaceDocumentTauriCapabilities;

  async load(input: WorkspaceDocumentScopeInput): Promise<WorkspaceDocument> {
    requireScope(input.workspacePath);
    const args: WorkspaceDocumentScopeIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        nodeId: input.nodeId,
        path: input.path,
      },
    };
    try {
      const response: unknown = await invoke('workspace_document_load', args);
      return mapWorkspaceDocumentIpc(response);
    } catch (cause) {
      throw normalizeWorkspaceDocumentError(cause);
    }
  }

  async save(input: SaveWorkspaceDocumentInput): Promise<SaveWorkspaceDocumentResult> {
    requireScope(input.workspacePath);
    if (input.content.length > 1_048_576) {
      throw new AppError('VALIDATION_ERROR', 'Workspace document exceeds the supported size');
    }
    const args: WorkspaceDocumentSaveIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        nodeId: input.nodeId,
        path: input.path,
        baseRevision: input.baseRevision,
        content: input.content,
      },
    };
    try {
      const response: unknown = await invoke('workspace_document_save', args);
      return mapSaveWorkspaceDocumentResultIpc(response);
    } catch (cause) {
      throw normalizeWorkspaceDocumentError(cause);
    }
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Workspace document workspace path is required');
  }
}

function normalizeWorkspaceDocumentError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, WORKSPACE_DOCUMENT_ERROR_MESSAGES[code]);
}
