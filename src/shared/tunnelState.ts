import type { TunnelWorkspaceSnapshot } from '../domain/tunnel';

export type TunnelMutationPending = 'create' | 'stop' | null;

export interface TunnelState {
  workspacePath: string | null;
  snapshot: TunnelWorkspaceSnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: TunnelMutationPending;
  mutationError: string | null;
  activeCount: number;
  refresh: () => Promise<boolean>;
  createTunnel: (localPort: number) => Promise<boolean>;
  stopTunnel: (tunnelId: string) => Promise<boolean>;
}

export function createTunnelState(
  workspacePath: string | null,
  snapshot: TunnelWorkspaceSnapshot | null,
  loading: boolean,
  error: string | null,
  mutationPending: TunnelMutationPending,
  mutationError: string | null,
  activeCount: number,
  refresh: () => Promise<boolean>,
  createTunnel: (localPort: number) => Promise<boolean>,
  stopTunnel: (tunnelId: string) => Promise<boolean>,
): TunnelState {
  return {
    workspacePath,
    snapshot,
    loading,
    error,
    mutationPending,
    mutationError,
    activeCount,
    refresh,
    createTunnel,
    stopTunnel,
  };
}
