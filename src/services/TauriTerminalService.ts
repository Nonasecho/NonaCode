import { invoke } from '@tauri-apps/api/core';
import type { TerminalService } from '../contracts/TerminalService';
import type {
  CloseTerminalSessionInput,
  CreateTerminalSessionInput,
  LoadTerminalSessionsInput,
  ResizeTerminalSessionInput,
  StopTerminalSessionInput,
  SubmitTerminalInputInput,
  TerminalCapabilities,
  TerminalMutationInput,
  TerminalWorkspaceSnapshot,
} from '../domain/terminalJobs';
import { terminalTauriCapabilities } from '../domain/terminalJobs';
import { mapTerminalSnapshotIpc } from '../adapters/tauri/mappers/terminalJobsMapper';
import { AppError, type AppErrorCode } from '../shared/types';

// Terminal inputs carry authored commands, so the adapter preserves only a
// validated error code and replaces every message/context with code-owned
// constants (see ipc-convention.md authored-content rule).
const TERMINAL_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Terminal network operation failed',
  IPC_ERROR: 'Terminal command failed',
  VALIDATION_ERROR: 'Terminal input is invalid',
  NOT_FOUND: 'Requested Terminal resource was not found',
  CONFLICT: 'Terminal command conflicts with current application state',
  PERMISSION_DENIED: 'Terminal command was denied by the operating system',
  IO_ERROR: 'Terminal command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Terminal operation is unavailable',
  UNKNOWN_ERROR: 'Terminal command failed',
};

export class TauriTerminalService implements TerminalService {
  /**
   * The real backend's capability projection is static for this route (config
   * DB persisted deterministic simulation; `hostExecution` stays disabled),
   * returned synchronously like TauriMcpServerService while the session
   * operations go over IPC.
   */
  getCapabilities(): TerminalCapabilities {
    return { ...terminalTauriCapabilities };
  }

  async loadSessions(input: LoadTerminalSessionsInput): Promise<TerminalWorkspaceSnapshot> {
    try {
      const response: unknown = await invoke('terminal_load_sessions', {
        input: { workspacePath: input.workspacePath },
      });
      return mapTerminalSnapshotIpc(response);
    } catch (error) {
      throw normalizeTerminalError(error);
    }
  }

  async createSession(input: CreateTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    return this.mutate('terminal_create_session', input);
  }

  async submitInput(input: SubmitTerminalInputInput): Promise<TerminalWorkspaceSnapshot> {
    return this.mutate('terminal_submit_input', input);
  }

  async resizeSession(input: ResizeTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    return this.mutate('terminal_resize_session', input);
  }

  async stopSession(input: StopTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    return this.mutate('terminal_stop_session', input);
  }

  async closeSession(input: CloseTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    return this.mutate('terminal_close_session', input);
  }

  private async mutate(
    command: string,
    input: TerminalMutationInput,
  ): Promise<TerminalWorkspaceSnapshot> {
    try {
      const response: unknown = await invoke(command, {
        input: projectTerminalMutation(input),
      });
      return mapTerminalSnapshotIpc(response);
    } catch (error) {
      throw normalizeTerminalError(error);
    }
  }
}

/**
 * Closed projection of a caller-owned Terminal mutation onto the declared wire
 * shape. Unknown properties (including any stray `secret` field) never reach
 * invoke, and only the fields required by the action are present.
 */
function projectTerminalMutation(input: TerminalMutationInput): {
  action: string;
  workspacePath: string;
  expectedRevision: number;
  sessionId?: string;
  input?: string;
  columns?: number;
  rows?: number;
} {
  const base = {
    action: input.action,
    workspacePath: input.workspacePath,
    expectedRevision: input.expectedRevision,
  };
  switch (input.action) {
    case 'create-session':
      return base;
    case 'submit-input':
      return { ...base, sessionId: input.sessionId, input: input.input };
    case 'resize-session':
      return {
        ...base,
        sessionId: input.sessionId,
        columns: input.columns,
        rows: input.rows,
      };
    case 'stop-session':
    case 'close-session':
      return { ...base, sessionId: input.sessionId };
    default:
      return assertNeverTerminalAction(input);
  }
}

function assertNeverTerminalAction(input: never): never {
  throw new AppError('UNSUPPORTED_OPERATION', 'Terminal mutation action is unavailable');
}

function normalizeTerminalError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, TERMINAL_ERROR_MESSAGES[code]);
}
