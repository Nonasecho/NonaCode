import { describe, expect, it } from 'vitest';

import {
  APP_SETTINGS_CAPABILITIES,
  APP_UPDATE_CAPABILITIES,
  appSettingsMutationValidationError,
  appSettingsSnapshotValidationError,
  appSettingsTauriCapabilities,
  appUpdateCommandInputValidationError,
  appUpdateSnapshotValidationError,
  appUpdateStatusDescription,
  appUpdateStatusLabel,
  appUpdateTauriCapabilities,
  cloneAppSettingsSnapshot,
  cloneAppUpdateSnapshot,
  compareAppVersions,
  resolveAppTheme,
} from './appSettings';
import {
  createAppSettingsFixture,
  createAppUpdateFixture,
} from '../mocks/fixtures/appSettingsFixtures';

describe('app settings domain', () => {
  it('validates complete settings and update fixtures', () => {
    expect(appSettingsSnapshotValidationError(createAppSettingsFixture())).toBeNull();
    expect(appUpdateSnapshotValidationError(createAppUpdateFixture())).toBeNull();
  });

  it('clones nested settings and update values', () => {
    const settings = createAppSettingsFixture();
    const update = createAppUpdateFixture();
    const settingsClone = cloneAppSettingsSnapshot(settings);
    const updateClone = cloneAppUpdateSnapshot(update);

    settingsClone.general.restoreLastSession = false;
    settingsClone.about.productName = 'Changed';
    updateClone.release!.notes = 'Changed';

    expect(settings.general.restoreLastSession).toBe(true);
    expect(settings.about.productName).toBe('NonaCode');
    expect(update.release?.notes).not.toBe('Changed');
    expect(updateClone.capabilities).not.toBe(update.capabilities);
  });

  it('rejects malformed capabilities, theme projection, and general state', () => {
    const fixture = createAppSettingsFixture();
    expect(appSettingsSnapshotValidationError({
      ...fixture,
      capabilities: { ...APP_SETTINGS_CAPABILITIES, theme: 'native' },
    })).toContain('能力');
    expect(appSettingsSnapshotValidationError({
      ...fixture,
      theme: 'dark',
      effectiveTheme: 'light',
    })).toContain('解析');
    expect(appSettingsSnapshotValidationError({
      ...fixture,
      general: { ...fixture.general, confirmBeforeQuit: 'yes' },
    })).toContain('通用');
  });

  it('accepts both the Mock and Tauri capability variants and rejects unknown keys', () => {
    const fixture = createAppSettingsFixture();
    expect(APP_SETTINGS_CAPABILITIES).toMatchObject({
      adapter: 'mock-scenario',
      persistence: 'session-only',
      theme: 'simulated',
      language: 'simulated',
      general: 'simulated',
      about: 'simulated',
    });
    expect(appSettingsTauriCapabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      theme: 'persisted',
      language: 'persisted',
      general: 'persisted',
      about: 'real',
    });
    expect(appSettingsSnapshotValidationError({
      ...fixture,
      capabilities: { ...appSettingsTauriCapabilities },
    })).toBeNull();
    expect(appSettingsSnapshotValidationError({
      ...fixture,
      capabilities: { ...appSettingsTauriCapabilities, extra: 'unknown' },
    })).toContain('能力');
    expect(appSettingsSnapshotValidationError({
      ...fixture,
      capabilities: { ...APP_SETTINGS_CAPABILITIES, persistence: 'file' },
    })).toContain('能力');
  });

  it('validates exhaustive revisioned mutation inputs', () => {
    expect(appSettingsMutationValidationError({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
    })).toBeNull();
    expect(appSettingsMutationValidationError({
      action: 'set-language',
      language: 'fr-FR',
      expectedRevision: 1,
    })).toContain('语言');
    expect(appSettingsMutationValidationError({
      action: 'set-confirm-before-quit',
      enabled: true,
      expectedRevision: 0,
    })).toContain('输入');
    expect(appSettingsMutationValidationError({
      action: 'unknown',
      expectedRevision: 1,
    })).toContain('动作');
  });

  it('validates update state correspondence and command revisions', () => {
    const fixture = createAppUpdateFixture();
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      capabilities: { ...APP_UPDATE_CAPABILITIES, download: 'native' },
    })).toContain('能力');
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      status: 'ready',
      progress: 50,
    })).toContain('进度');
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      status: 'up-to-date',
    })).toContain('不应携带');
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      checkedAt: '2026-07-23',
    })).toContain('检查时间');
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      status: 'ready',
      progress: 100,
      downloadedAt: null,
    })).toContain('完成时间');
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      status: 'up-to-date',
      release: null,
      currentVersion: '0.2.0',
      latestVersion: '0.2.0',
      progress: 20,
    })).toContain('进度');
    expect(appUpdateCommandInputValidationError({ expectedRevision: 1 })).toBeNull();
    expect(appUpdateCommandInputValidationError({ expectedRevision: -1 })).toContain('输入');
  });

  it('accepts both Mock and Tauri update capability variants and rejects unknown keys', () => {
    const fixture = createAppUpdateFixture();
    expect(APP_UPDATE_CAPABILITIES).toMatchObject({
      adapter: 'mock-scenario',
      persistence: 'session-only',
      check: 'simulated',
      download: 'simulated',
    });
    expect(appUpdateTauriCapabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      check: 'simulated',
      download: 'simulated',
    });
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      capabilities: { ...appUpdateTauriCapabilities },
    })).toBeNull();
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      capabilities: { ...appUpdateTauriCapabilities, extra: 'unknown' },
    })).toContain('能力');
    expect(appUpdateSnapshotValidationError({
      ...fixture,
      capabilities: { ...APP_UPDATE_CAPABILITIES, check: 'native' },
    })).toContain('能力');
  });

  it('switches update status copy by adapter', () => {
    expect(appUpdateStatusLabel('available', 'mock-scenario')).toBe('发现 Mock 更新');
    expect(appUpdateStatusLabel('available', 'tauri')).toBe('发现新版本');
    expect(appUpdateStatusLabel('up-to-date', 'tauri')).toBe('已是最新版本');
    expect(appUpdateStatusLabel('ready', 'tauri')).toBe('更新已准备好');
    expect(appUpdateStatusDescription('ready', 'tauri')).not.toContain('Mock');
    expect(appUpdateStatusDescription('available', 'tauri')).toBe('可下载一个确定性的发布包，不会连接网络。');
  });

  it('resolves themes and compares bounded dotted versions deterministically', () => {
    expect(resolveAppTheme('system')).toBe('light');
    expect(resolveAppTheme('system', 'dark')).toBe('dark');
    expect(resolveAppTheme('dark')).toBe('dark');
    expect(compareAppVersions('0.2.0', '0.1.9')).toBeGreaterThan(0);
    expect(compareAppVersions('1.0', '1.0.0')).toBe(0);
    expect(compareAppVersions('1.0.0', '2.0.0')).toBeLessThan(0);
  });

  it('keeps every update status presentation explicit', () => {
    for (const status of ['available', 'up-to-date', 'ready'] as const) {
      expect(appUpdateStatusLabel(status)).not.toBe('');
      expect(appUpdateStatusDescription(status)).not.toBe('');
    }
  });
});
