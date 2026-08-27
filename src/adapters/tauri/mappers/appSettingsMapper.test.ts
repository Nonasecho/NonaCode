import { describe, expect, it } from 'vitest';
import { appSettingsTauriCapabilities } from '../../../domain/appSettings';
import { createAppSettingsFixture } from '../../../mocks/fixtures/appSettingsFixtures';
import { AppError } from '../../../shared/types';
import { mapAppSettingsSnapshotIpc } from './appSettingsMapper';

function appSettingsSnapshotPayload(
  overrides: Partial<Record<string, unknown>> = {},
): {
  revision: number;
  capabilities: Record<string, string>;
  theme: string;
  effectiveTheme: string;
  language: string;
  general: Record<string, unknown>;
  about: Record<string, unknown>;
  network: Record<string, unknown>;
} {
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

describe('mapAppSettingsSnapshotIpc', () => {
  it('maps a valid Tauri snapshot to detached domain data', () => {
    const payload = appSettingsSnapshotPayload();
    const mapped = mapAppSettingsSnapshotIpc(payload);

    expect(mapped).toMatchObject({
      revision: 2,
      theme: 'dark',
      effectiveTheme: 'dark',
      language: 'zh-CN',
      general: {
        restoreLastSession: true,
        desktopNotifications: true,
        confirmBeforeQuit: false,
      },
    });
    expect(mapped).not.toBe(payload);
    expect(mapped.general).not.toBe(payload.general);
    expect(mapped.about).not.toBe(payload.about);
    expect(mapped.network).not.toBe(payload.network);
    expect(mapped.network).toMatchObject({
      proxyMode: 'custom',
      proxyUrl: 'http://corp-user@192.168.3.19:8080',
      proxyCredential: { status: 'configured', updatedAt: '2026-08-16T09:30:00.000Z' },
    });
    expect(mapped.capabilities).toEqual({ ...appSettingsTauriCapabilities });
  });

  it('accepts the Mock capability variant as well', () => {
    const fixture = createAppSettingsFixture();
    expect(mapAppSettingsSnapshotIpc({
      ...fixture,
      capabilities: { ...fixture.capabilities },
    }).capabilities).toMatchObject({
      adapter: 'mock-scenario',
      persistence: 'session-only',
      theme: 'simulated',
    });
  });

  it('rejects malformed scalar, enum, and capability fields', () => {
    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      revision: 'one',
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      theme: 'sepia',
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      effectiveTheme: 'auto',
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      language: 'fr-FR',
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      capabilities: { ...appSettingsTauriCapabilities, theme: 'native' },
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      capabilities: { ...appSettingsTauriCapabilities, extra: 'unknown' },
    })).toThrow(AppError);
  });

  it('rejects malformed nested general and about objects', () => {
    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      general: { ...appSettingsSnapshotPayload().general, restoreLastSession: 'yes' },
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      general: 'not-an-object',
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      about: { ...appSettingsSnapshotPayload().about, channel: 'nightly' },
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      about: null,
    })).toThrow(AppError);
  });

  it('rejects payloads that violate the domain theme projection', () => {
    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      theme: 'system',
      effectiveTheme: 'dark',
    })).toThrow(/App settings snapshot/);
  });

  it('rejects malformed network blocks including password-bearing urls', () => {
    // A proxy URL carrying a password userinfo must never pass validation.
    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      network: {
        proxyMode: 'custom',
        proxyUrl: 'http://corp-user:hunter2@192.168.3.19:8080',
        proxyCredential: { status: 'configured', updatedAt: '2026-08-16T09:30:00.000Z' },
      },
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      network: { ...appSettingsSnapshotPayload().network, proxyMode: 'proxy' },
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      network: { proxyMode: 'system', proxyUrl: 'http://192.168.3.19:8080', proxyCredential: { status: 'missing', updatedAt: null } },
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      network: {
        proxyMode: 'custom',
        proxyUrl: 'http://192.168.3.19:8080',
        proxyCredential: { status: 'configured', updatedAt: null },
      },
    })).toThrow(AppError);

    expect(() => mapAppSettingsSnapshotIpc({
      ...appSettingsSnapshotPayload(),
      network: null,
    })).toThrow(AppError);
  });
});
