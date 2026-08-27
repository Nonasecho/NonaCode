import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appSettingsTauriCapabilities } from '../domain/appSettings';
import { TauriAppSettingsService } from './TauriAppSettingsService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

function appSettingsSnapshotPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    revision: 2,
    capabilities: { ...appSettingsTauriCapabilities },
    theme: 'dark',
    effectiveTheme: 'dark',
    language: 'zh-CN',
    general: {
      restoreLastSession: true,
      desktopNotifications: true,
      confirmBeforeQuit: false,
    },
    about: {
      productName: 'NonaCode',
      version: '0.1.0',
      channel: 'stable',
      build: 'mock-desktop-2026.07',
      license: 'Internal Mock product surface',
      boundary: '本页面展示应用与版本信息；不连接网络或修改桌面应用。',
    },
    network: {
      proxyMode: 'custom',
      proxyUrl: 'http://corp-user@192.168.3.19:8080',
      proxyCredential: { status: 'configured', updatedAt: '2026-08-16T09:30:00.000Z' },
    },
    ...overrides,
  };
}

describe('TauriAppSettingsService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('invokes the exact app settings commands with camelCase arguments', async () => {
    const service = new TauriAppSettingsService();
    invokeMock
      .mockResolvedValueOnce(appSettingsSnapshotPayload())
      .mockResolvedValueOnce(appSettingsSnapshotPayload());

    await service.loadSettings();
    await service.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
    });

    expect(invokeMock.mock.calls).toEqual([
      ['app_settings_load'],
      ['mutate_settings', {
        input: { action: 'set-theme', expectedRevision: 1, theme: 'dark' },
      }],
    ]);
  });

  it('projects every mutation action onto its closed DTO shape', async () => {
    const service = new TauriAppSettingsService();
    invokeMock.mockResolvedValue(appSettingsSnapshotPayload());

    await service.mutateSettings({
      action: 'set-language',
      language: 'en-US',
      expectedRevision: 1,
    });
    await service.mutateSettings({
      action: 'set-restore-last-session',
      enabled: false,
      expectedRevision: 1,
    });
    await service.mutateSettings({
      action: 'set-desktop-notifications',
      enabled: false,
      expectedRevision: 1,
    });
    await service.mutateSettings({
      action: 'set-confirm-before-quit',
      enabled: true,
      expectedRevision: 1,
    });

    expect(invokeMock.mock.calls.map((call) => call[1])).toEqual([
      { input: { action: 'set-language', expectedRevision: 1, language: 'en-US' } },
      { input: { action: 'set-restore-last-session', expectedRevision: 1, enabled: false } },
      { input: { action: 'set-desktop-notifications', expectedRevision: 1, enabled: false } },
      { input: { action: 'set-confirm-before-quit', expectedRevision: 1, enabled: true } },
    ]);
  });

  it('projects set-network onto its closed DTO with the tri-state password', async () => {
    const service = new TauriAppSettingsService();
    invokeMock.mockResolvedValue(appSettingsSnapshotPayload());

    await service.mutateSettings({
      action: 'set-network',
      mode: 'custom',
      url: 'http://corp-user:hunter2@192.168.3.19:8080',
      password: 'explicit-password',
      expectedRevision: 1,
    });
    await service.mutateSettings({
      action: 'set-network',
      mode: 'direct',
      url: '',
      expectedRevision: 2,
    });
    await service.mutateSettings({
      action: 'set-network',
      mode: 'custom',
      url: 'http://192.168.3.19:8080',
      password: '',
      expectedRevision: 3,
    });

    expect(invokeMock.mock.calls.map((call) => call[1])).toEqual([
      {
        input: {
          action: 'set-network',
          expectedRevision: 1,
          mode: 'custom',
          url: 'http://corp-user:hunter2@192.168.3.19:8080',
          password: 'explicit-password',
        },
      },
      { input: { action: 'set-network', expectedRevision: 2, mode: 'direct', url: '', password: undefined } },
      { input: { action: 'set-network', expectedRevision: 3, mode: 'custom', url: 'http://192.168.3.19:8080', password: '' } },
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = appSettingsSnapshotPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriAppSettingsService().loadSettings();

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.general).not.toBe(payload.general);
  });

  it('closes the request DTO against hostile extra fields including secrets', async () => {
    invokeMock.mockResolvedValueOnce(appSettingsSnapshotPayload()).mockResolvedValueOnce(appSettingsSnapshotPayload());

    const service = new TauriAppSettingsService();
    await service.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
      secret: 'app-settings-secret-must-not-cross-ipc',
    } as never);
    await service.mutateSettings({
      action: 'set-confirm-before-quit',
      enabled: true,
      expectedRevision: 2,
      sourceText: 'private-payload-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'mutate_settings',
      { input: { action: 'set-theme', expectedRevision: 1, theme: 'dark' } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'mutate_settings',
      { input: { action: 'set-confirm-before-quit', expectedRevision: 2, enabled: true } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code for structured failures and normalizes the rest to IPC_ERROR', async () => {
    const service = new TauriAppSettingsService();

    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'expectedRevision' },
    });
    const structured = await service.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 7,
    }).catch((cause: unknown) => cause);
    expect(structured).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'expectedRevision' },
    });

    invokeMock.mockRejectedValueOnce('legacy app settings failure');
    const legacy = await service.loadSettings().catch((cause: unknown) => cause);
    expect(legacy).toMatchObject({ code: 'IPC_ERROR', message: 'legacy app settings failure' });

    invokeMock.mockResolvedValueOnce({ ...appSettingsSnapshotPayload(), revision: 'one' });
    const mapper = await service.loadSettings().catch((cause: unknown) => cause);
    expect(mapper).toMatchObject({ code: 'IPC_ERROR' });
  });
});
