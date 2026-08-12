import { invoke } from '@tauri-apps/api/core';
import type { GitReviewService } from '../contracts/GitReviewService';
import type {
  GitDiffInput,
  GitFileDiff,
  GitReviewScopeInput,
  GitReviewState,
  SetGitChangeViewedInput,
} from '../domain/workspaceGit';
import type {
  GitDiffIpcArgs,
  GitReviewScopeIpcArgs,
  SetGitChangeViewedIpcArgs,
} from '../adapters/tauri/ipc/gitReview';
import {
  mapGitFileDiffIpc,
  mapGitReviewStateIpc,
} from '../adapters/tauri/mappers/gitReviewMapper';
import { tauriGitReviewCapabilities } from '../domain/workspaceGit';
import { AppError, type AppErrorCode } from '../shared/types';

const GIT_REVIEW_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Git review operation failed',
  IPC_ERROR: 'Git review command failed',
  VALIDATION_ERROR: 'Git review input is invalid',
  NOT_FOUND: 'Requested Git review scope was not found',
  CONFLICT: 'Git review command conflicts with current review state',
  PERMISSION_DENIED: 'Git review command was denied by the operating system',
  IO_ERROR: 'Git review command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Git review operation is unavailable',
  UNKNOWN_ERROR: 'Git review command failed',
};

export class TauriGitReviewService implements GitReviewService {
  readonly capabilities = tauriGitReviewCapabilities;

  async diff(input: GitDiffInput): Promise<GitFileDiff> {
    requireScope(input.workspacePath);
    const args: GitDiffIpcArgs = { input };
    try {
      const response: unknown = await invoke('git_review_diff', args);
      return mapGitFileDiffIpc(response, input);
    } catch (cause) {
      throw normalizeGitReviewError(cause);
    }
  }

  async review(input: GitReviewScopeInput): Promise<GitReviewState> {
    requireScope(input.workspacePath);
    const args: GitReviewScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('git_review_review', args);
      return mapGitReviewStateIpc(response, input);
    } catch (cause) {
      throw normalizeGitReviewError(cause);
    }
  }

  async setViewed(input: SetGitChangeViewedInput): Promise<GitReviewState> {
    requireScope(input.workspacePath);
    const args: SetGitChangeViewedIpcArgs = { input };
    try {
      const response: unknown = await invoke('git_review_set_viewed', args);
      return mapGitReviewStateIpc(response, input);
    } catch (cause) {
      throw normalizeGitReviewError(cause);
    }
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Git review workspace path is required');
  }
}

function normalizeGitReviewError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, GIT_REVIEW_ERROR_MESSAGES[code]);
}
