import type { TunnelWorkspaceState } from '../../domain/tunnel';
import {
  cloneTunnelWorkspaceState,
  localTunnelValidationError,
  tunnelWorkspaceStateValidationError,
} from '../../domain/tunnel';

export const TUNNEL_PUBLIC_URL_ORIGIN = 'https://local-tunnel.preview.invalid';

const richFixture: TunnelWorkspaceState = {
  revision: 1,
  tunnel: {
    id: 'tunnel-fixture-active',
    localPort: 4_173,
    publicUrl: 'https://local-tunnel.preview.invalid/tunnel-fixture-active',
    status: 'active',
    createdAt: '2026-07-17T23:52:00.000Z',
    updatedAt: '2026-07-17T23:52:00.000Z',
    stoppedAt: null,
    failureMessage: null,
  },
};

export function createTunnelFixture(workspacePath: string): TunnelWorkspaceState {
  const fixture = workspacePath === '/mock/workspace'
    ? richFixture
    : { revision: 1, tunnel: null };
  const error = tunnelWorkspaceStateValidationError(fixture);
  if (error) throw new Error(error);
  return cloneTunnelWorkspaceState(fixture);
}

export function createTunnelPublicUrl(tunnelId: string): string {
  const publicUrl = new URL(`/${encodeURIComponent(tunnelId)}`, TUNNEL_PUBLIC_URL_ORIGIN).toString();
  const error = localTunnelValidationError({
    id: tunnelId,
    localPort: 1,
    publicUrl,
    status: 'active',
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T00:00:00.000Z',
    stoppedAt: null,
    failureMessage: null,
  });
  if (error) throw new Error(error);
  return publicUrl;
}
