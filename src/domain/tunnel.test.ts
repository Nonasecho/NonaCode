import { describe, expect, it } from 'vitest';
import {
  activeTunnelCount,
  cloneTunnelMutationInput,
  cloneTunnelWorkspaceSnapshot,
  createTunnelInput,
  localTunnelValidationError,
  parseTunnelPortDraft,
  stopTunnelInput,
  tunnelCapabilities,
  tunnelLoadInputValidationError,
  tunnelMutationValidationError,
  tunnelPortValidationError,
  tunnelStatusLabel,
  tunnelTauriCapabilities,
  tunnelWorkspaceSnapshotValidationError,
  type TunnelWorkspaceSnapshot,
} from './tunnel';

const activeSnapshot: TunnelWorkspaceSnapshot = {
  workspacePath: '/workspace',
  revision: 2,
  capabilities: { ...tunnelCapabilities },
  tunnel: {
    id: 'local-tunnel-1',
    localPort: 4_173,
    publicUrl: 'https://local-tunnel.preview.invalid/local-tunnel-1',
    status: 'active',
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T00:00:00.000Z',
    stoppedAt: null,
    failureMessage: null,
  },
};

describe('Tunnel domain', () => {
  it('constructs exhaustive validated mutation inputs', () => {
    expect(createTunnelInput('/workspace', 1, 8_080)).toEqual({
      action: 'create-tunnel',
      workspacePath: '/workspace',
      expectedRevision: 1,
      localPort: 8_080,
    });
    expect(stopTunnelInput('/workspace', 2, 'local-tunnel-1')).toEqual({
      action: 'stop-tunnel',
      workspacePath: '/workspace',
      expectedRevision: 2,
      tunnelId: 'local-tunnel-1',
    });
    const input = createTunnelInput('/workspace', 1, 8_080);
    expect(cloneTunnelMutationInput(input)).toEqual(input);
    expect(cloneTunnelMutationInput(input)).not.toBe(input);
    expect(() => createTunnelInput('/workspace', 1, 0)).toThrow('integer from 1 through 65535');
    expect(tunnelMutationValidationError({ action: 'unknown', workspacePath: '/workspace', expectedRevision: 1 }))
      .toBe('Tunnel mutation action is invalid');
    expect(tunnelLoadInputValidationError({ workspacePath: ' ' })).toContain('Workspace path');
    expect(tunnelMutationValidationError({
      action: 'stop-tunnel', workspacePath: '/workspace', expectedRevision: 1, tunnelId: ' bad-id ',
    })).toBe('Tunnel ID is invalid');
  });

  it('validates port bounds and complete capability/scope shape', () => {
    expect(tunnelPortValidationError(1)).toBeNull();
    expect(tunnelPortValidationError(65_535)).toBeNull();
    expect(tunnelPortValidationError(65_536)).not.toBeNull();
    expect(tunnelPortValidationError(1.5)).not.toBeNull();
    expect(parseTunnelPortDraft(' 8080 ')).toBe(8_080);
    expect(() => parseTunnelPortDraft('1e3')).toThrow('whole number');
    expect(() => parseTunnelPortDraft('65536')).toThrow('through 65535');
    expect(tunnelWorkspaceSnapshotValidationError(activeSnapshot)).toBeNull();
    expect(tunnelWorkspaceSnapshotValidationError({
      ...activeSnapshot,
      capabilities: { ...activeSnapshot.capabilities, networkExposure: 'enabled' },
    })).toBe('Tunnel capabilities are invalid');
    expect(tunnelWorkspaceSnapshotValidationError({ ...activeSnapshot, workspacePath: ' /workspace ' }))
      .toContain('Workspace path');
    expect(tunnelWorkspaceSnapshotValidationError({ ...activeSnapshot, revision: 0 }))
      .toContain('revision');
  });

  it('accepts the Tauri capability variant and rejects unknown variants', () => {
    const tauriSnapshot: TunnelWorkspaceSnapshot = {
      ...activeSnapshot,
      capabilities: { ...tunnelTauriCapabilities },
    };
    expect(tauriSnapshot.capabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      exposure: 'simulated',
      hostExecution: 'disabled',
      networkExposure: 'disabled',
      scope: 'workspace',
    });
    expect(tunnelWorkspaceSnapshotValidationError(tauriSnapshot)).toBeNull();
    // The Mock variant stays valid after the widening.
    expect(tunnelWorkspaceSnapshotValidationError(activeSnapshot)).toBeNull();
    // Unknown variants are rejected: adapter and persistence are the only
    // fields that vary across implementations.
    expect(tunnelWorkspaceSnapshotValidationError({
      ...activeSnapshot,
      capabilities: { ...tunnelTauriCapabilities, adapter: 'host' },
    })).toBe('Tunnel capabilities are invalid');
    expect(tunnelWorkspaceSnapshotValidationError({
      ...activeSnapshot,
      capabilities: { ...tunnelTauriCapabilities, persistence: 'disk' },
    })).toBe('Tunnel capabilities are invalid');
    expect(tunnelWorkspaceSnapshotValidationError({
      ...activeSnapshot,
      capabilities: { ...tunnelTauriCapabilities, exposure: 'real' },
    })).toBe('Tunnel capabilities are invalid');
    expect(tunnelWorkspaceSnapshotValidationError({
      ...activeSnapshot,
      capabilities: { ...tunnelTauriCapabilities, scope: 'global' },
    })).toBe('Tunnel capabilities are invalid');
  });

  it('enforces active, stopped, and failed metadata invariants', () => {
    expect(localTunnelValidationError(activeSnapshot.tunnel)).toBeNull();
    expect(localTunnelValidationError({
      ...activeSnapshot.tunnel,
      status: 'stopped',
      updatedAt: '2026-07-18T00:01:00.000Z',
      stoppedAt: '2026-07-18T00:01:00.000Z',
    })).toBeNull();
    expect(localTunnelValidationError({
      ...activeSnapshot.tunnel,
      status: 'failed',
      publicUrl: null,
      failureMessage: 'Fixture relay unavailable',
    })).toBeNull();
    expect(localTunnelValidationError({ ...activeSnapshot.tunnel, publicUrl: 'http://example.invalid/tunnel' }))
      .toContain('HTTPS');
    expect(localTunnelValidationError({ ...activeSnapshot.tunnel, stoppedAt: activeSnapshot.tunnel!.createdAt }))
      .toContain('Active Tunnel metadata');
    expect(localTunnelValidationError({
      ...activeSnapshot.tunnel,
      status: 'failed',
      publicUrl: null,
      failureMessage: null,
    })).toContain('Failed Tunnel metadata');

    const invalidCases: Array<[Record<string, unknown>, string]> = [
      [{ ...activeSnapshot.tunnel!, id: 'bad id' }, 'Tunnel ID'],
      [{ ...activeSnapshot.tunnel!, localPort: 65_536 }, 'local port'],
      [{ ...activeSnapshot.tunnel!, status: 'pending' }, 'status'],
      [{ ...activeSnapshot.tunnel!, createdAt: 'not-a-time' }, 'createdAt'],
      [{ ...activeSnapshot.tunnel!, updatedAt: 'not-a-time' }, 'updatedAt'],
      [{ ...activeSnapshot.tunnel!, stoppedAt: 'not-a-time' }, 'stoppedAt'],
      [{ ...activeSnapshot.tunnel!, publicUrl: 'http://local-tunnel.preview.invalid/tunnel' }, 'HTTPS'],
      [{ ...activeSnapshot.tunnel!, publicUrl: 'https://local-tunnel.preview.invalid/tunnel#hash' }, 'HTTPS'],
      [{ ...activeSnapshot.tunnel!, failureMessage: ' '.repeat(501) }, 'failure message'],
      [{ ...activeSnapshot.tunnel!, updatedAt: '2026-07-17T23:51:59.000Z' }, 'updatedAt'],
    ];
    for (const [candidate, expected] of invalidCases) {
      expect(localTunnelValidationError(candidate)).toContain(expected);
    }
  });

  it('returns detached snapshots and typed presentation projections', () => {
    const clone = cloneTunnelWorkspaceSnapshot(activeSnapshot);
    expect(clone).toEqual(activeSnapshot);
    expect(clone).not.toBe(activeSnapshot);
    expect(clone.tunnel).not.toBe(activeSnapshot.tunnel);
    clone.tunnel!.localPort = 9_999;
    expect(activeSnapshot.tunnel!.localPort).toBe(4_173);
    expect(activeTunnelCount(activeSnapshot)).toBe(1);
    expect(activeTunnelCount({ ...activeSnapshot, tunnel: null })).toBe(0);
    expect(tunnelStatusLabel('active')).toBe('运行中');
    expect(tunnelStatusLabel('stopped')).toBe('已停止');
    expect(tunnelStatusLabel('failed')).toBe('失败');
  });
});
