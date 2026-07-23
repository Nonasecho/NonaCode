import { describe, expect, it } from 'vitest';

import { MockAppSettingsStore } from '../mocks/MockAppSettingsStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockAppUpdateService } from './MockAppUpdateService';

describe('MockAppUpdateService', () => {
  it('loads, checks, and downloads without leaving the runtime boundary', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const service = new MockAppUpdateService(runtime, new MockAppSettingsStore(runtime));

    const initial = await service.loadUpdate();
    const checked = await service.checkForUpdates({ expectedRevision: initial.revision });
    const ready = await service.downloadUpdate({ expectedRevision: checked.revision });

    expect(ready).toMatchObject({ revision: 3, status: 'ready', progress: 100 });
    expect(runtime.getEvents()).toEqual([
      'appUpdate.load',
      'appUpdate.check',
      'appUpdate.download',
    ]);
  });

  it('keeps canonical state after an injected download failure', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const store = new MockAppSettingsStore(runtime);
    const service = new MockAppUpdateService(runtime, store);
    runtime.injectError('appUpdate.download', new Error('download failed'));

    await expect(service.downloadUpdate({ expectedRevision: 1 })).rejects.toThrow('download failed');
    expect(store.readUpdate()).toMatchObject({ revision: 1, status: 'available', progress: 0 });
  });

  it('rejects malformed commands before logging events', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const service = new MockAppUpdateService(runtime, new MockAppSettingsStore(runtime));

    await expect(service.checkForUpdates({ expectedRevision: 0 })).rejects.toThrow('输入');
    await expect(service.downloadUpdate({ expectedRevision: -1 })).rejects.toThrow('输入');
    expect(runtime.getEvents()).toEqual([]);
  });
});
