import { describe, expect, it } from 'vitest';

import { ScenarioRuntime } from './scenarioRuntime';
import { MockAppSettingsStore } from './MockAppSettingsStore';
import { AppError } from '../shared/types';

describe('MockAppSettingsStore', () => {
  it('returns detached settings and update snapshots', () => {
    const store = createStore();
    const settings = store.readSettings();
    const update = store.readUpdate();
    settings.general.restoreLastSession = false;
    update.release!.notes = 'changed';

    expect(store.readSettings().general.restoreLastSession).toBe(true);
    expect(store.readUpdate().release?.notes).not.toBe('changed');
  });

  it('applies theme, language, and general mutations one revision at a time', () => {
    const store = createStore();
    let settings = store.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
    });
    expect(settings).toMatchObject({ revision: 2, theme: 'dark', effectiveTheme: 'dark' });

    settings = store.mutateSettings({
      action: 'set-language',
      language: 'en-US',
      expectedRevision: 2,
    });
    expect(settings).toMatchObject({ revision: 3, language: 'en-US' });

    settings = store.mutateSettings({
      action: 'set-desktop-notifications',
      enabled: false,
      expectedRevision: 3,
    });
    expect(settings.general.desktopNotifications).toBe(false);
    expect(settings.revision).toBe(4);
  });

  it('rejects stale mutations atomically', () => {
    const store = createStore();
    expect(() => store.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 9,
    })).toThrow(AppError);
    expect(store.readSettings()).toMatchObject({
      revision: 1,
      theme: 'system',
      effectiveTheme: 'light',
    });
  });

  it('checks and downloads the deterministic update with independent revisions', () => {
    const runtime = new ScenarioRuntime({ epoch: Date.parse('2026-07-23T08:00:00.000Z') });
    const store = new MockAppSettingsStore(runtime);

    const checked = store.checkForUpdates({ expectedRevision: 1 });
    expect(checked).toMatchObject({
      revision: 2,
      status: 'available',
      checkedAt: '2026-07-23T08:00:00.000Z',
      progress: 0,
    });

    runtime.step(1_000);
    const ready = store.downloadUpdate({ expectedRevision: 2 });
    expect(ready).toMatchObject({
      revision: 3,
      status: 'ready',
      progress: 100,
      downloadedAt: '2026-07-23T08:00:01.000Z',
    });
    expect(store.readSettings().revision).toBe(1);
  });

  it('rejects stale and unavailable downloads without changing update state', () => {
    const store = createStore();
    expect(() => store.downloadUpdate({ expectedRevision: 2 })).toThrow('已变化');
    const ready = store.downloadUpdate({ expectedRevision: 1 });
    expect(() => store.downloadUpdate({ expectedRevision: ready.revision })).toThrow('没有可下载');
    expect(store.readUpdate()).toEqual(ready);
  });

  it('resets both canonical domains', () => {
    const store = createStore();
    store.mutateSettings({ action: 'set-theme', theme: 'dark', expectedRevision: 1 });
    store.downloadUpdate({ expectedRevision: 1 });
    store.reset();
    expect(store.readSettings()).toMatchObject({ revision: 1, theme: 'system' });
    expect(store.readUpdate()).toMatchObject({ revision: 1, status: 'available', progress: 0 });
  });
});

function createStore(): MockAppSettingsStore {
  return new MockAppSettingsStore(new ScenarioRuntime({ delayMs: 0 }));
}
