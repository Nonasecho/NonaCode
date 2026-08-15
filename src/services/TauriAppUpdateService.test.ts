import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appUpdateTauriCapabilities } from '../domain/appSettings';
import { TauriAppUpdateService } from './TauriAppUpdateService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

function appUpdateSnapshotPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    revision: 2,
    capabilities: { ...appUpdateTauriCapabilities },
    currentVersion: '0.1.0',
    latestVersion: '0.2.0',
    status: 'available',
    release: {
      version: '0.2.0',
      name: 'Mock Settings Refresh',
      notes: '新增设置与确定性更新流程，用于桌面交互验收。',
      publishedAt: '2026-07-23T00:00:00.000Z',
      sizeLabel: '18 MB (Mock)',
    },
    checkedAt: null,
    downloadedAt: null,
    progress: 0,
    ...overrides,
  };
}

describe('TauriAppUpdateService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('invokes the exact app update commands with camelCase arguments', async () => {
    const service = new TauriAppUpdateService();
    invokeMock
      .mockResolvedValueOnce(appUpdateSnapshotPayload())
      .mockResolvedValueOnce(appUpdateSnapshotPayload())
      .mockResolvedValueOnce(appUpdateSnapshotPayload());

    await service.loadUpdate();
    await service.checkForUpdates({ expectedRevision: 1 });
    await service.downloadUpdate({ expectedRevision: 2 });

    expect(invokeMock.mock.calls).toEqual([
      ['app_update_load'],
      ['check_for_updates', { input: { expectedRevision: 1 } }],
      ['download_update', { input: { expectedRevision: 2 } }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = appUpdateSnapshotPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriAppUpdateService().loadUpdate();

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.release).not.toBe(payload.release);
  });

  it('closes the request DTO against hostile extra fields including secrets', async () => {
    invokeMock
      .mockResolvedValueOnce(appUpdateSnapshotPayload())
      .mockResolvedValueOnce(appUpdateSnapshotPayload());

    const service = new TauriAppUpdateService();
    await service.checkForUpdates({
      expectedRevision: 1,
      secret: 'app-update-secret-must-not-cross-ipc',
    } as never);
    await service.downloadUpdate({
      expectedRevision: 2,
      sourceText: 'private-payload-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'check_for_updates',
      { input: { expectedRevision: 1 } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'download_update',
      { input: { expectedRevision: 2 } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code for structured failures and normalizes the rest to IPC_ERROR', async () => {
    const service = new TauriAppUpdateService();

    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'expectedRevision' },
    });
    const structured = await service.checkForUpdates({ expectedRevision: 9 })
      .catch((cause: unknown) => cause);
    expect(structured).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'expectedRevision' },
    });

    invokeMock.mockRejectedValueOnce('legacy app update failure');
    const legacy = await service.loadUpdate().catch((cause: unknown) => cause);
    expect(legacy).toMatchObject({ code: 'IPC_ERROR', message: 'legacy app update failure' });

    invokeMock.mockResolvedValueOnce({ ...appUpdateSnapshotPayload(), progress: 'fast' });
    const mapper = await service.loadUpdate().catch((cause: unknown) => cause);
    expect(mapper).toMatchObject({ code: 'IPC_ERROR' });
  });
});
