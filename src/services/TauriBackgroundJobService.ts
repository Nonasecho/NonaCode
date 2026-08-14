import { invoke } from '@tauri-apps/api/core';
import type { BackgroundJobService } from '../contracts/BackgroundJobService';
import type {
  BackgroundJobCapabilities,
  BackgroundJobMutationInput,
  BackgroundJobWorkspaceSnapshot,
  LoadBackgroundJobsInput,
  StartBackgroundJobInput,
  StopBackgroundJobInput,
} from '../domain/terminalJobs';
import { backgroundJobTauriCapabilities } from '../domain/terminalJobs';
import { mapBackgroundJobSnapshotIpc } from '../adapters/tauri/mappers/terminalJobsMapper';
import { AppError, type AppErrorCode } from '../shared/types';

// Background Job inputs carry authored commands, so the adapter preserves only
// a validated error code and replaces every message/context with code-owned
// constants (see ipc-convention.md authored-content rule).
const BACKGROUND_JOB_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Background Job network operation failed',
  IPC_ERROR: 'Background Job command failed',
  VALIDATION_ERROR: 'Background Job input is invalid',
  NOT_FOUND: 'Requested Background Job resource was not found',
  CONFLICT: 'Background Job command conflicts with current application state',
  PERMISSION_DENIED: 'Background Job command was denied by the operating system',
  IO_ERROR: 'Background Job command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Background Job operation is unavailable',
  UNKNOWN_ERROR: 'Background Job command failed',
};

export class TauriBackgroundJobService implements BackgroundJobService {
  /**
   * The real backend's capability projection is static for this route (config
   * DB persisted deterministic simulation; `hostExecution` stays disabled),
   * returned synchronously like TauriMcpServerService while the job operations
   * go over IPC.
   */
  getCapabilities(): BackgroundJobCapabilities {
    return { ...backgroundJobTauriCapabilities };
  }

  async loadJobs(input: LoadBackgroundJobsInput): Promise<BackgroundJobWorkspaceSnapshot> {
    try {
      const response: unknown = await invoke('background_job_load_jobs', {
        input: { workspacePath: input.workspacePath },
      });
      return mapBackgroundJobSnapshotIpc(response);
    } catch (error) {
      throw normalizeBackgroundJobError(error);
    }
  }

  async startJob(input: StartBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot> {
    return this.mutate('background_job_start_job', input);
  }

  async stopJob(input: StopBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot> {
    return this.mutate('background_job_stop_job', input);
  }

  private async mutate(
    command: string,
    input: BackgroundJobMutationInput,
  ): Promise<BackgroundJobWorkspaceSnapshot> {
    try {
      const response: unknown = await invoke(command, {
        input: projectBackgroundJobMutation(input),
      });
      return mapBackgroundJobSnapshotIpc(response);
    } catch (error) {
      throw normalizeBackgroundJobError(error);
    }
  }
}

/**
 * Closed projection of a caller-owned Background Job mutation onto the declared
 * wire shape. Unknown properties (including any stray `secret` field) never
 * reach invoke, and only the fields required by the action are present.
 */
function projectBackgroundJobMutation(input: BackgroundJobMutationInput): {
  action: string;
  workspacePath: string;
  expectedRevision: number;
  jobId?: string;
  command?: string;
} {
  const base = {
    action: input.action,
    workspacePath: input.workspacePath,
    expectedRevision: input.expectedRevision,
  };
  switch (input.action) {
    case 'start-job':
      return { ...base, command: input.command };
    case 'stop-job':
      return { ...base, jobId: input.jobId };
    default:
      return assertNeverJobAction(input);
  }
}

function assertNeverJobAction(input: never): never {
  throw new AppError('UNSUPPORTED_OPERATION', 'Background Job mutation action is unavailable');
}

function normalizeBackgroundJobError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, BACKGROUND_JOB_ERROR_MESSAGES[code]);
}
