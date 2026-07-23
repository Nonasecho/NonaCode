import { describe, expect, it } from 'vitest';

import { MockAppSettingsStore } from '../mocks/MockAppSettingsStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockAppSettingsService } from './MockAppSettingsService';

describe('MockAppSettingsService', () => {
  it('loads and mutates through operation-name-only runtime events', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const store = new MockAppSettingsStore(runtime);
    const service = new MockAppSettingsService(runtime, store);

    const initial = await service.loadSettings();
    const next = await service.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: initial.revision,
    });

    expect(next).toMatchObject({ revision: 2, theme: 'dark', effectiveTheme: 'dark' });
    expect(runtime.getEvents()).toEqual(['appSettings.load', 'appSettings.mutate']);
  });

  it('rolls back an injected service failure', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const store = new MockAppSettingsStore(runtime);
    const service = new MockAppSettingsService(runtime, store);
    runtime.injectError('appSettings.mutate', new Error('injected'));

    await expect(service.mutateSettings({
      action: 'set-language',
      language: 'en-US',
      expectedRevision: 1,
    })).rejects.toThrow('injected');
    expect(store.readSettings()).toMatchObject({ revision: 1, language: 'zh-CN' });
    expect(runtime.getEvents()).toEqual(['appSettings.mutate']);
  });

  it('rejects malformed inputs before logging an event', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const service = new MockAppSettingsService(runtime, new MockAppSettingsStore(runtime));

    await expect(service.mutateSettings({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 0,
    })).rejects.toThrow('输入');
    expect(runtime.getEvents()).toEqual([]);
  });
});
