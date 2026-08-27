import {
  APP_SETTINGS_CAPABILITIES,
  APP_UPDATE_CAPABILITIES,
  resolveAppTheme,
  type AppSettingsSnapshot,
  type AppUpdateSnapshot,
} from '../../domain/appSettings';

export const appAboutFixture = {
  productName: 'NonaCode',
  version: '0.1.0',
  channel: 'stable' as const,
  build: 'mock-desktop-2026.07',
  license: 'Internal Mock product surface',
  boundary: '本页面展示应用与版本信息；不连接网络或修改桌面应用。',
};

export const appUpdateReleaseFixture = {
  version: '0.2.0',
  name: 'Mock Settings Refresh',
  notes: '新增设置与确定性更新流程，用于桌面交互验收。',
  publishedAt: '2026-07-23T00:00:00.000Z',
  sizeLabel: '18 MB (Mock)',
};

export function createAppSettingsFixture(): AppSettingsSnapshot {
  const theme = 'system' as const;
  return {
    revision: 1,
    capabilities: { ...APP_SETTINGS_CAPABILITIES },
    theme,
    effectiveTheme: resolveAppTheme(theme),
    language: 'zh-CN',
    general: {
      restoreLastSession: true,
      desktopNotifications: true,
      confirmBeforeQuit: false,
    },
    about: { ...appAboutFixture },
    network: {
      proxyMode: 'system',
      proxyUrl: '',
      proxyCredential: { status: 'missing', updatedAt: null },
    },
  };
}

export function createAppUpdateFixture(): AppUpdateSnapshot {
  return {
    revision: 1,
    capabilities: { ...APP_UPDATE_CAPABILITIES },
    currentVersion: appAboutFixture.version,
    latestVersion: appUpdateReleaseFixture.version,
    status: 'available',
    release: { ...appUpdateReleaseFixture },
    checkedAt: null,
    downloadedAt: null,
    progress: 0,
  };
}
