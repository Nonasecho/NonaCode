import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tunnelTauriCapabilities } from '../domain/tunnel';
import { TauriTunnelService } from './TauriTunnelService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

function snapshotPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
    ...overrides,
  };
}

describe('TauriTunnelService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports only the capabilities this route can execute', () => {
    const capabilities = new TauriTunnelService().getCapabilities();

    expect(capabilities).toEqual(tunnelTauriCapabilities);
    expect(capabilities).not.toBe(tunnelTauriCapabilities);
    expect(capabilities).toMatchObject({
      adapter: 'tauri',
      exposure: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      networkExposure: 'disabled',
      scope: 'workspace',
    });
  });

  it('invokes the exact Tunnel commands with camelCase arguments', async () => {
    const service = new TauriTunnelService();
    invokeMock
      .mockResolvedValueOnce(snapshotPayload())
      .mockResolvedValueOnce(snapshotPayload())
      .mockResolvedValueOnce(snapshotPayload());

    await service.load({ workspacePath: '/mock/workspace' });
    await service.create({
      action: 'create-tunnel',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      localPort: 8_080,
    });
    await service.stop({
      action: 'stop-tunnel',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      tunnelId: 'local-tunnel-1',
    });

    expect(invokeMock.mock.calls).toEqual([
      ['tunnel_load', { input: { workspacePath: '/mock/workspace' } }],
      ['tunnel_create', { input: { action: 'create-tunnel', workspacePath: '/mock/workspace', expectedRevision: 1, localPort: 8080 } }],
      ['tunnel_stop', { input: { action: 'stop-tunnel', workspacePath: '/mock/workspace', expectedRevision: 2, tunnelId: 'local-tunnel-1' } }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = snapshotPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriTunnelService().load({ workspacePath: '/mock/workspace' });

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.tunnel).not.toBe(payload.tunnel);
  });

  it('closes the request DTOs against hostile extra fields including secrets', async () => {
    invokeMock.mockResolvedValueOnce(snapshotPayload()).mockResolvedValueOnce(snapshotPayload());

    const service = new TauriTunnelService();
    await service.create({
      action: 'create-tunnel',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      localPort: 8_080,
      secret: 'tunnel-secret-must-not-cross-ipc',
    } as never);
    await service.stop({
      action: 'stop-tunnel',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      tunnelId: 'local-tunnel-1',
      secret: 'stop-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'tunnel_create',
      { input: { action: 'create-tunnel', workspacePath: '/mock/workspace', expectedRevision: 1, localPort: 8080 } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'tunnel_stop',
      { input: { action: 'stop-tunnel', workspacePath: '/mock/workspace', expectedRevision: 2, tunnelId: 'local-tunnel-1' } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code but replaces backend text for structured failures', async () => {
    const privateText = 'private-tunnel-workspace';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `Tunnel rejected authored workspace ${privateText}`,
      context: { field: 'workspacePath' },
    });

    const error = await new TauriTunnelService().create({
      action: 'create-tunnel',
      workspacePath: '/private/workspace',
      expectedRevision: 1,
      localPort: 8_080,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Tunnel input is invalid',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes legacy string, native, mapper, and hostile failures to IPC_ERROR', async () => {
    const privateText = 'private-tunnel-failure';
    const service = new TauriTunnelService();

    invokeMock.mockRejectedValueOnce(`legacy Tunnel failure ${privateText}`);
    const legacyError = await service.load({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(legacyError).toMatchObject({ code: 'IPC_ERROR', message: 'Tunnel command failed' });
    expect(String(legacyError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(new Error(`native Tunnel failure ${privateText}`));
    const nativeError = await service.load({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(nativeError).toMatchObject({ code: 'IPC_ERROR', message: 'Tunnel command failed' });
    expect(String(nativeError)).not.toContain(privateText);

    invokeMock.mockResolvedValueOnce({ ...snapshotPayload(), revision: privateText });
    const mapperError = await service.load({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'Tunnel command failed' });
    expect(String(mapperError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await service.load({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'Tunnel command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });
});
