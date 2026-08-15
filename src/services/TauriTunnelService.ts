import { invoke } from '@tauri-apps/api/core';
import type { TunnelService } from '../contracts/TunnelService';
import type {
  CreateTunnelInput,
  LoadTunnelInput,
  StopTunnelInput,
  TunnelCapabilities,
  TunnelMutationInput,
  TunnelWorkspaceSnapshot,
} from '../domain/tunnel';
import { tunnelTauriCapabilities } from '../domain/tunnel';
import { mapTunnelSnapshotIpc } from '../adapters/tauri/mappers/tunnelMapper';
import { AppError, type AppErrorCode } from '../shared/types';

// Tunnel inputs carry authored workspace paths and ports, so the adapter
// preserves only a validated error code and replaces every message/context
// with code-owned constants (see ipc-convention.md authored-content rule).
const TUNNEL_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Tunnel network operation failed',
  IPC_ERROR: 'Tunnel command failed',
  VALIDATION_ERROR: 'Tunnel input is invalid',
  NOT_FOUND: 'Requested Tunnel resource was not found',
  CONFLICT: 'Tunnel command conflicts with current application state',
  PERMISSION_DENIED: 'Tunnel command was denied by the operating system',
  IO_ERROR: 'Tunnel command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Tunnel operation is unavailable',
  UNKNOWN_ERROR: 'Tunnel command failed',
};

export class TauriTunnelService implements TunnelService {
  /**
   * The real backend's capability projection is static for this route (config
   * DB persisted deterministic simulation; `hostExecution` and
   * `networkExposure` stay disabled), returned synchronously like
   * TauriMcpServerService while the tunnel operations go over IPC.
   */
  getCapabilities(): TunnelCapabilities {
    return { ...tunnelTauriCapabilities };
  }

  async load(input: LoadTunnelInput): Promise<TunnelWorkspaceSnapshot> {
    try {
      const response: unknown = await invoke('tunnel_load', {
        input: { workspacePath: input.workspacePath },
      });
      return mapTunnelSnapshotIpc(response);
    } catch (error) {
      throw normalizeTunnelError(error);
    }
  }

  async create(input: CreateTunnelInput): Promise<TunnelWorkspaceSnapshot> {
    return this.mutate('tunnel_create', input);
  }

  async stop(input: StopTunnelInput): Promise<TunnelWorkspaceSnapshot> {
    return this.mutate('tunnel_stop', input);
  }

  private async mutate(
    command: string,
    input: TunnelMutationInput,
  ): Promise<TunnelWorkspaceSnapshot> {
    try {
      const response: unknown = await invoke(command, {
        input: projectTunnelMutation(input),
      });
      return mapTunnelSnapshotIpc(response);
    } catch (error) {
      throw normalizeTunnelError(error);
    }
  }
}

/**
 * Closed projection of a caller-owned Tunnel mutation onto the declared wire
 * shape. Unknown properties (including any stray `secret` field) never reach
 * invoke, and only the fields required by the action are present.
 */
function projectTunnelMutation(input: TunnelMutationInput): {
  action: string;
  workspacePath: string;
  expectedRevision: number;
  localPort?: number;
  tunnelId?: string;
} {
  const base = {
    action: input.action,
    workspacePath: input.workspacePath,
    expectedRevision: input.expectedRevision,
  };
  switch (input.action) {
    case 'create-tunnel':
      return { ...base, localPort: input.localPort };
    case 'stop-tunnel':
      return { ...base, tunnelId: input.tunnelId };
    default:
      return assertNeverTunnelAction(input);
  }
}

function assertNeverTunnelAction(input: never): never {
  throw new AppError('UNSUPPORTED_OPERATION', 'Tunnel mutation action is unavailable');
}

function normalizeTunnelError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, TUNNEL_ERROR_MESSAGES[code]);
}
