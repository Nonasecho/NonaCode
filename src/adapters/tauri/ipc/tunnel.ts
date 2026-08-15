/**
 * Tunnel IPC wire types (Task 9.2.1).
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTOs and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface TunnelCapabilitiesIpcDto {
  adapter: string;
  exposure: string;
  persistence: string;
  hostExecution: string;
  networkExposure: string;
  scope: string;
}

export interface LocalTunnelIpcDto {
  id: string;
  localPort: number;
  publicUrl: string | null;
  status: 'active' | 'stopped' | 'failed';
  createdAt: string;
  updatedAt: string;
  stoppedAt: string | null;
  failureMessage: string | null;
}

export interface TunnelWorkspaceSnapshotIpcDto {
  workspacePath: string;
  revision: number;
  capabilities: TunnelCapabilitiesIpcDto;
  tunnel: LocalTunnelIpcDto | null;
}

/** Load command takes one closed `input` argument. */
export interface TunnelLoadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
  };
}

export type TunnelMutationActionIpc = 'create-tunnel' | 'stop-tunnel';

/**
 * Shared Tunnel mutation wire shape: `action` discriminates and only the
 * fields required by that action are present.
 */
export interface TunnelMutationIpcArgs extends Record<string, unknown> {
  input: {
    action: TunnelMutationActionIpc;
    workspacePath: string;
    expectedRevision: number;
    localPort?: number;
    tunnelId?: string;
  };
}
