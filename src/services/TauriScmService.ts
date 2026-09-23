import { invoke } from '@tauri-apps/api/core';
import type { ScmService } from '../contracts/ScmService';
import type {
  DiscardGitChangeInput,
  GitHistoryInput,
  GitHistorySnapshot,
  GitRemoteOpInput,
  GitRemoteOpResult,
  ScmScopeInput,
  ScmWorkspaceSnapshot,
} from '../domain/workspaceGit';
import type {
  DiscardGitChangeIpcArgs,
  GitHistoryIpcArgs,
  GitRemoteOpIpcArgs,
  ScmLoadIpcArgs,
} from '../adapters/tauri/ipc/scm';
import { mapGitRemoteOpResultIpc } from '../adapters/tauri/mappers/scmMapper';
import {
  mapGitHistorySnapshotIpc,
  mapScmWorkspaceSnapshotIpc,
} from '../adapters/tauri/mappers/scmMapper';
import { tauriScmCapabilities } from '../domain/workspaceGit';
import { AppError, type AppErrorCode } from '../shared/types';
import { normalizeServiceError } from '../adapters/tauri/errorNormalization';

const SCM_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'SCM operation failed',
  IPC_ERROR: 'SCM command failed',
  VALIDATION_ERROR: 'SCM input is invalid',
  NOT_FOUND: 'Requested SCM scope was not found',
  CONFLICT: 'SCM command conflicts with current workspace state',
  PERMISSION_DENIED: 'SCM command was denied by the operating system',
  IO_ERROR: 'SCM command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'SCM operation is unavailable',
  UNKNOWN_ERROR: 'SCM command failed',
};

export class TauriScmService implements ScmService {
  readonly capabilities = tauriScmCapabilities;

  async load(input: ScmScopeInput): Promise<ScmWorkspaceSnapshot> {
    requireScope(input.workspacePath);
    const args: ScmLoadIpcArgs = { input };
    try {
      const response: unknown = await invoke('scm_load', args);
      const snapshot = mapScmWorkspaceSnapshotIpc(response);
      // The mapper validates the snapshot against its own fields; the service
      // additionally guarantees the returned scope matches the request so a
      // backend serving a different workspace cannot reach the application.
      if (snapshot.workspacePath !== input.workspacePath) {
        throw new AppError('IPC_ERROR', SCM_ERROR_MESSAGES.IPC_ERROR);
      }
      if (input.branchName !== null && snapshot.inspectedBranch !== input.branchName) {
        throw new AppError('IPC_ERROR', SCM_ERROR_MESSAGES.IPC_ERROR);
      }
      return snapshot;
    } catch (cause) {
      throw normalizeScmError(cause);
    }
  }

  async history(input: GitHistoryInput): Promise<GitHistorySnapshot> {
    requireScope(input.workspacePath);
    const args: GitHistoryIpcArgs = { input };
    try {
      const response: unknown = await invoke('scm_history', args);
      const snapshot = mapGitHistorySnapshotIpc(response);
      if (snapshot.workspacePath !== input.workspacePath || snapshot.branchName !== input.branchName) {
        throw new AppError('IPC_ERROR', SCM_ERROR_MESSAGES.IPC_ERROR);
      }
      return snapshot;
    } catch (cause) {
      throw normalizeScmError(cause);
    }
  }

  async discardChange(input: DiscardGitChangeInput): Promise<void> {
    requireScope(input.workspacePath);
    const args: DiscardGitChangeIpcArgs = { input };
    try {
      await invoke('git_review_discard_change', args);
    } catch (cause) {
      throw normalizeScmError(cause);
    }
  }

  async pullRemote(input: GitRemoteOpInput): Promise<GitRemoteOpResult> {
    return remoteOp('scm_remote_pull', input);
  }

  async pushRemote(input: GitRemoteOpInput): Promise<GitRemoteOpResult> {
    return remoteOp('scm_remote_push', input);
  }
}

async function remoteOp(command: string, input: GitRemoteOpInput): Promise<GitRemoteOpResult> {
  requireScope(input.workspacePath);
  const args: GitRemoteOpIpcArgs = { input };
  try {
    const response: unknown = await invoke(command, args);
    return mapGitRemoteOpResultIpc(response);
  } catch (cause) {
    throw normalizeScmError(cause);
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'SCM workspace path is required');
  }
}

function normalizeScmError(error: unknown): AppError {
  return normalizeServiceError(error, SCM_ERROR_MESSAGES);
}
