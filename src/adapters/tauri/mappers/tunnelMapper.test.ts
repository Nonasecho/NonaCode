import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/types';
import { mapTunnelSnapshotIpc } from './tunnelMapper';

function activeSnapshotPayload(): Record<string, unknown> {
  return {
    workspacePath: '/mock/workspace',
    revision: 2,
    capabilities: {
      adapter: 'tauri',
      exposure: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      networkExposure: 'disabled',
      scope: 'workspace',
    },
    tunnel: {
      id: 'local-tunnel-1',
      localPort: 8_080,
      publicUrl: 'https://local-tunnel.preview.invalid/local-tunnel-1',
      status: 'active',
      createdAt: '2026-08-16T09:30:00.000Z',
      updatedAt: '2026-08-16T09:30:00.000Z',
      stoppedAt: null,
      failureMessage: null,
    },
  };
}

function emptySnapshotPayload(): Record<string, unknown> {
  return {
    workspacePath: '/workspace',
    revision: 1,
    capabilities: {
      adapter: 'mock-scenario',
      exposure: 'simulated',
      persistence: 'session-only',
      hostExecution: 'disabled',
      networkExposure: 'disabled',
      scope: 'workspace',
    },
    tunnel: null,
  };
}

describe('tunnelMapper', () => {
  it('maps a valid active snapshot to detached domain data', () => {
    const payload = activeSnapshotPayload();
    const mapped = mapTunnelSnapshotIpc(payload);

    expect(mapped).toEqual({
      workspacePath: '/mock/workspace',
      revision: 2,
      capabilities: {
        adapter: 'tauri',
        exposure: 'simulated',
        persistence: 'config',
        hostExecution: 'disabled',
        networkExposure: 'disabled',
        scope: 'workspace',
      },
      tunnel: expect.objectContaining({
        id: 'local-tunnel-1',
        localPort: 8_080,
        status: 'active',
        stoppedAt: null,
        failureMessage: null,
      }),
    });
    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.tunnel).not.toBe(payload.tunnel);
  });

  it('maps a valid empty snapshot with a null tunnel', () => {
    const payload = emptySnapshotPayload();
    const mapped = mapTunnelSnapshotIpc(payload);

    expect(mapped).toMatchObject({
      workspacePath: '/workspace',
      revision: 1,
      capabilities: { adapter: 'mock-scenario', persistence: 'session-only' },
      tunnel: null,
    });
  });

  it('rejects missing or wrong scalar fields', () => {
    const { tunnel, ...missingTunnel } = activeSnapshotPayload();
    expect(() => mapTunnelSnapshotIpc(missingTunnel)).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({ ...activeSnapshotPayload(), revision: 'two' })).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({ ...activeSnapshotPayload(), workspacePath: 42 })).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({ ...activeSnapshotPayload(), tunnel: [] })).toThrowError(AppError);
    // Keep the destructured value referenced for the missing-field case.
    void tunnel;
  });

  it('rejects invalid capability enums and tunnel statuses', () => {
    const payload = activeSnapshotPayload() as {
      capabilities: Record<string, unknown>;
      tunnel: Record<string, unknown>;
    };
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      capabilities: { ...payload.capabilities, adapter: 'wasm' },
    })).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      capabilities: { ...payload.capabilities, persistence: 'disk' },
    })).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      capabilities: { ...payload.capabilities, networkExposure: 'enabled' },
    })).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      tunnel: { ...payload.tunnel, status: 'pending' },
    })).toThrowError(AppError);
  });

  it('rejects wrong nullability on tunnel fields', () => {
    const payload = activeSnapshotPayload() as { tunnel: Record<string, unknown> };
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      tunnel: { ...payload.tunnel, publicUrl: 42 },
    })).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      tunnel: { ...payload.tunnel, stoppedAt: 'not-a-time' },
    })).toThrowError(AppError);
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      tunnel: { ...payload.tunnel, localPort: 8_080.5 },
    })).toThrowError(AppError);
  });

  it('rejects domain-inconsistent tunnel metadata', () => {
    const payload = activeSnapshotPayload() as { tunnel: Record<string, unknown> };
    // Active tunnels cannot carry a stoppedAt.
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      tunnel: { ...payload.tunnel, stoppedAt: '2026-08-16T09:31:00.000Z' },
    })).toThrowError(AppError);
    // Stopped tunnels require a canonical public URL.
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      tunnel: {
        ...payload.tunnel,
        status: 'stopped',
        stoppedAt: '2026-08-16T09:31:00.000Z',
        publicUrl: 'http://local-tunnel.preview.invalid/local-tunnel-1',
      },
    })).toThrowError(AppError);
    // Failed tunnels cannot be active-shaped.
    expect(() => mapTunnelSnapshotIpc({
      ...payload,
      tunnel: {
        ...payload.tunnel,
        status: 'failed',
        publicUrl: null,
        failureMessage: 'Fixture relay unavailable',
        stoppedAt: '2026-08-16T09:31:00.000Z',
      },
    })).toThrowError(AppError);
  });
});
