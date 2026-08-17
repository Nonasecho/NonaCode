import { describe, expect, it, vi } from 'vitest';

import type { AppSettingsService } from '../../contracts/AppSettingsService';
import type { AppUpdateService } from '../../contracts/AppUpdateService';
import type { AppSettingsSnapshot } from '../../domain/appSettings';
import {
  createAppSettingsFixture,
  createAppUpdateFixture,
} from '../../mocks/fixtures/appSettingsFixtures';
import { AppSettingsController } from './AppSettingsController';

describe('AppSettingsController', () => {
  it('validates, clones, and revision-checks current results', async () => {
    const settings = createAppSettingsFixture();
    const update = createAppUpdateFixture();
    const settingsService: AppSettingsService = {
      loadSettings: vi.fn().mockResolvedValue(settings),
      mutateSettings: vi.fn().mockResolvedValue({
        ...settings,
        revision: 2,
        theme: 'dark',
        effectiveTheme: 'dark',
      }),
    };
    const updateService: AppUpdateService = {
      loadUpdate: vi.fn().mockResolvedValue(update),
      checkForUpdates: vi.fn().mockResolvedValue({ ...update, revision: 2 }),
      downloadUpdate: vi.fn(),
    };
    const controller = new AppSettingsController(settingsService, updateService);

    const loaded = await controller.loadSettings();
    loaded!.general.restoreLastSession = false;
    expect(settings.general.restoreLastSession).toBe(true);
    expect(await controller.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
    })).toMatchObject({ revision: 2, theme: 'dark' });
    expect(await controller.checkForUpdates({ expectedRevision: 1 })).toMatchObject({ revision: 2 });
  });

  it('rejects malformed service output as IPC errors', async () => {
    const settings = createAppSettingsFixture();
    const update = createAppUpdateFixture();
    const controller = new AppSettingsController(
      {
        loadSettings: vi.fn().mockResolvedValue({ ...settings, effectiveTheme: 'dark' }),
        mutateSettings: vi.fn().mockResolvedValue({ ...settings, revision: 9 }),
      },
      {
        loadUpdate: vi.fn().mockResolvedValue({ ...update, progress: 25 }),
        checkForUpdates: vi.fn().mockResolvedValue({ ...update, revision: 7 }),
        downloadUpdate: vi.fn(),
      },
    );

    await expect(controller.loadSettings()).rejects.toThrow('appSettings.error.settingsLoad');
    await expect(controller.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
    })).rejects.toThrow('appSettings.error.revision');
    await expect(controller.loadUpdate()).rejects.toThrow('appSettings.error.updateLoad');
    await expect(controller.checkForUpdates({ expectedRevision: 1 })).rejects.toThrow('appSettings.error.updateRevision');
  });

  it('suppresses replaced settings success and failure independently', async () => {
    const fixture = createAppSettingsFixture();
    let resolveFirst!: (snapshot: AppSettingsSnapshot) => void;
    let rejectSecond!: (cause: Error) => void;
    const first = new Promise<AppSettingsSnapshot>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<AppSettingsSnapshot>((_, reject) => { rejectSecond = reject; });
    const settingsService: AppSettingsService = {
      loadSettings: vi.fn()
        .mockImplementationOnce(() => first)
        .mockImplementationOnce(() => second),
      mutateSettings: vi.fn(),
    };
    const controller = new AppSettingsController(settingsService, staticUpdateService());

    const firstResult = controller.loadSettings();
    const secondResult = controller.loadSettings();
    resolveFirst(fixture);
    rejectSecond(new Error('current failure'));

    await expect(firstResult).resolves.toBeNull();
    await expect(secondResult).rejects.toThrow('current failure');
  });

  it('cancels every pending domain epoch', async () => {
    const fixture = createAppSettingsFixture();
    const update = createAppUpdateFixture();
    let resolveSettings!: (snapshot: AppSettingsSnapshot) => void;
    let resolveUpdate!: (snapshot: typeof update) => void;
    const controller = new AppSettingsController(
      {
        loadSettings: () => new Promise((resolve) => { resolveSettings = resolve; }),
        mutateSettings: vi.fn(),
      },
      {
        loadUpdate: () => new Promise((resolve) => { resolveUpdate = resolve; }),
        checkForUpdates: vi.fn(),
        downloadUpdate: vi.fn(),
      },
    );
    const settingsRead = controller.loadSettings();
    const updateRead = controller.loadUpdate();
    controller.cancelAll();
    resolveSettings(fixture);
    resolveUpdate(update);

    await expect(settingsRead).resolves.toBeNull();
    await expect(updateRead).resolves.toBeNull();
  });
});

function staticUpdateService(): AppUpdateService {
  const update = createAppUpdateFixture();
  return {
    loadUpdate: vi.fn().mockResolvedValue(update),
    checkForUpdates: vi.fn().mockResolvedValue({ ...update, revision: 2 }),
    downloadUpdate: vi.fn().mockResolvedValue({
      ...update,
      revision: 2,
      status: 'ready',
      progress: 100,
    }),
  };
}
