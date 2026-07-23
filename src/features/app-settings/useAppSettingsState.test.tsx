import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AppSettingsService } from '../../contracts/AppSettingsService';
import type { AppUpdateService } from '../../contracts/AppUpdateService';
import type { AppSettingsSnapshot, AppUpdateSnapshot } from '../../domain/appSettings';
import { MockAppSettingsStore } from '../../mocks/MockAppSettingsStore';
import {
  createAppSettingsFixture,
  createAppUpdateFixture,
} from '../../mocks/fixtures/appSettingsFixtures';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockAppSettingsService } from '../../services/MockAppSettingsService';
import { MockAppUpdateService } from '../../services/MockAppUpdateService';
import { useAppSettingsState } from './useAppSettingsState';

describe('useAppSettingsState', () => {
  it('loads both domains only while active and commits typed setting mutations', async () => {
    const services = createServices();
    const loadSettings = vi.spyOn(services.settings, 'loadSettings');
    const loadUpdate = vi.spyOn(services.updates, 'loadUpdate');
    const { result, rerender } = renderHook(
      ({ active }) => useAppSettingsState(services.settings, services.updates, active),
      { initialProps: { active: false } },
    );

    expect(loadSettings).not.toHaveBeenCalled();
    expect(loadUpdate).not.toHaveBeenCalled();
    rerender({ active: true });
    await waitFor(() => expect(result.current.settingsSnapshot).not.toBeNull());
    await waitFor(() => expect(result.current.updateSnapshot).not.toBeNull());

    await act(async () => {
      expect(await result.current.setTheme('dark')).toBe(true);
    });
    expect(result.current.settingsSnapshot).toMatchObject({
      revision: 2,
      theme: 'dark',
      effectiveTheme: 'dark',
    });

    await act(async () => {
      expect(await result.current.setGeneralPreference('confirmBeforeQuit', true)).toBe(true);
    });
    expect(result.current.settingsSnapshot?.general.confirmBeforeQuit).toBe(true);
  });

  it('keeps reads and writes mutually locked within each domain', async () => {
    const settingsFixture = createAppSettingsFixture();
    const updateFixture = createAppUpdateFixture();
    let resolveSettingsRefresh!: (snapshot: AppSettingsSnapshot) => void;
    let resolveSettingsMutation!: (snapshot: AppSettingsSnapshot) => void;
    let resolveUpdateRefresh!: (snapshot: AppUpdateSnapshot) => void;
    let resolveUpdateCheck!: (snapshot: AppUpdateSnapshot) => void;
    const loadSettings = vi.fn()
      .mockResolvedValueOnce(settingsFixture)
      .mockImplementationOnce(() => new Promise<AppSettingsSnapshot>((resolve) => {
        resolveSettingsRefresh = resolve;
      }));
    const mutateSettings = vi.fn(() => new Promise<AppSettingsSnapshot>((resolve) => {
      resolveSettingsMutation = resolve;
    }));
    const loadUpdate = vi.fn()
      .mockResolvedValueOnce(updateFixture)
      .mockImplementationOnce(() => new Promise<AppUpdateSnapshot>((resolve) => {
        resolveUpdateRefresh = resolve;
      }));
    const checkForUpdates = vi.fn(() => new Promise<AppUpdateSnapshot>((resolve) => {
      resolveUpdateCheck = resolve;
    }));
    const settings: AppSettingsService = { loadSettings, mutateSettings };
    const updates: AppUpdateService = {
      loadUpdate,
      checkForUpdates,
      downloadUpdate: vi.fn(),
    };
    const { result } = renderHook(
      () => useAppSettingsState(settings, updates, true),
    );
    await waitFor(() => expect(result.current.settingsSnapshot).not.toBeNull());
    await waitFor(() => expect(result.current.updateSnapshot).not.toBeNull());

    let settingsRefresh!: Promise<boolean>;
    act(() => { settingsRefresh = result.current.refreshSettings(); });
    await waitFor(() => expect(result.current.settingsLoading).toBe(true));
    await act(async () => {
      expect(await result.current.setTheme('dark')).toBe(false);
    });
    expect(mutateSettings).not.toHaveBeenCalled();
    await act(async () => {
      resolveSettingsRefresh(settingsFixture);
      expect(await settingsRefresh).toBe(true);
    });

    let settingsMutation!: Promise<boolean>;
    act(() => { settingsMutation = result.current.setTheme('dark'); });
    await waitFor(() => expect(result.current.settingsMutationPending).toBe(true));
    await act(async () => {
      expect(await result.current.refreshSettings()).toBe(false);
    });
    expect(loadSettings).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveSettingsMutation({
        ...settingsFixture,
        revision: 2,
        theme: 'dark',
        effectiveTheme: 'dark',
      });
      expect(await settingsMutation).toBe(true);
    });

    let updateRefresh!: Promise<boolean>;
    act(() => { updateRefresh = result.current.refreshUpdate(); });
    await waitFor(() => expect(result.current.updateLoading).toBe(true));
    await act(async () => {
      expect(await result.current.checkForUpdates()).toBe(false);
    });
    expect(checkForUpdates).not.toHaveBeenCalled();
    await act(async () => {
      resolveUpdateRefresh(updateFixture);
      expect(await updateRefresh).toBe(true);
    });

    let updateCheck!: Promise<boolean>;
    act(() => { updateCheck = result.current.checkForUpdates(); });
    await waitFor(() => expect(result.current.updatePendingAction).toBe('check'));
    await act(async () => {
      expect(await result.current.refreshUpdate()).toBe(false);
    });
    expect(loadUpdate).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveUpdateCheck({
        ...updateFixture,
        revision: 2,
        checkedAt: '2026-07-23T00:00:00.000Z',
      });
      expect(await updateCheck).toBe(true);
    });
  });

  it('retains safe setting retry intent after an infrastructure failure', async () => {
    const services = createServices();
    const { result } = renderHook(
      () => useAppSettingsState(services.settings, services.updates, true),
    );
    await waitFor(() => expect(result.current.settingsSnapshot).not.toBeNull());
    services.runtime.injectError('appSettings.mutate', new Error('private payload must not render'));

    await act(async () => {
      expect(await result.current.setLanguage('en-US')).toBe(false);
    });
    expect(result.current.settingsMutationError).toBe('无法保存应用设置');
    expect(result.current.settingsMutationError).not.toContain('private payload');
    expect(result.current.settingsMutationRetryAvailable).toBe(true);

    services.runtime.clearError('appSettings.mutate');
    act(() => result.current.retrySettingsMutation());
    await waitFor(() => expect(result.current.settingsSnapshot?.language).toBe('en-US'));
    expect(result.current.settingsMutationRetryAvailable).toBe(false);
  });

  it('retries content-free update actions and reaches ready state', async () => {
    const services = createServices();
    const { result } = renderHook(
      () => useAppSettingsState(services.settings, services.updates, true),
    );
    await waitFor(() => expect(result.current.updateSnapshot).not.toBeNull());
    services.runtime.injectError('appUpdate.download', new Error('release payload'));

    await act(async () => {
      expect(await result.current.downloadUpdate()).toBe(false);
    });
    expect(result.current.updateActionError).toBe('无法下载 Mock 更新');
    expect(result.current.updateRetryAvailable).toBe(true);

    services.runtime.clearError('appUpdate.download');
    act(() => result.current.retryUpdateAction());
    await waitFor(() => expect(result.current.updateSnapshot?.status).toBe('ready'));
    expect(result.current.updateSnapshot?.progress).toBe(100);
  });

  it('clears incompatible projections and loads replacement services', async () => {
    const initial = createServices();
    let resolveSettings!: (snapshot: AppSettingsSnapshot) => void;
    let resolveUpdate!: (snapshot: AppUpdateSnapshot) => void;
    const replacementSettings: AppSettingsService = {
      loadSettings: () => new Promise((resolve) => { resolveSettings = resolve; }),
      mutateSettings: vi.fn(),
    };
    const replacementUpdates: AppUpdateService = {
      loadUpdate: () => new Promise((resolve) => { resolveUpdate = resolve; }),
      checkForUpdates: vi.fn(),
      downloadUpdate: vi.fn(),
    };
    const initialProps: {
      settings: AppSettingsService;
      updates: AppUpdateService;
    } = {
      settings: initial.settings,
      updates: initial.updates,
    };
    const { result, rerender } = renderHook(
      ({ settings, updates }) => useAppSettingsState(settings, updates, true),
      { initialProps },
    );
    await waitFor(() => expect(result.current.settingsSnapshot).not.toBeNull());

    rerender({ settings: replacementSettings, updates: replacementUpdates });
    await waitFor(() => expect(result.current.settingsSnapshot).toBeNull());
    expect(result.current.updateSnapshot).toBeNull();

    await act(async () => {
      resolveSettings({ ...createAppSettingsFixture(), language: 'en-US' });
      resolveUpdate(createAppUpdateFixture());
    });
    await waitFor(() => expect(result.current.settingsSnapshot?.language).toBe('en-US'));
  });

  it('suppresses late load failures after the surface becomes inactive', async () => {
    let rejectSettings!: (cause: Error) => void;
    let rejectUpdate!: (cause: Error) => void;
    const settings: AppSettingsService = {
      loadSettings: () => new Promise((_, reject) => { rejectSettings = reject; }),
      mutateSettings: vi.fn(),
    };
    const updates: AppUpdateService = {
      loadUpdate: () => new Promise((_, reject) => { rejectUpdate = reject; }),
      checkForUpdates: vi.fn(),
      downloadUpdate: vi.fn(),
    };
    const { result, rerender } = renderHook(
      ({ active }) => useAppSettingsState(settings, updates, active),
      { initialProps: { active: true } },
    );
    await waitFor(() => expect(result.current.settingsLoading).toBe(true));
    rerender({ active: false });

    await act(async () => {
      rejectSettings(new Error('late settings failure'));
      rejectUpdate(new Error('late update failure'));
      await Promise.resolve();
    });
    expect(result.current.settingsError).toBeNull();
    expect(result.current.updateError).toBeNull();
  });
});

function createServices() {
  const runtime = new ScenarioRuntime({ delayMs: 0 });
  const store = new MockAppSettingsStore(runtime);
  return {
    runtime,
    settings: new MockAppSettingsService(runtime, store),
    updates: new MockAppUpdateService(runtime, store),
  };
}
