import { describe, expect, it } from 'vitest';

import { MockSystemToolsStore } from '../mocks/MockSystemToolsStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockSystemToolSettingsService } from './MockSystemToolSettingsService';

describe('MockSystemToolSettingsService', () => {
  it('uses operation-name-only events and shared store state', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const service = new MockSystemToolSettingsService(runtime, new MockSystemToolsStore());
    const initial = await service.load();
    const next = await service.setPermission({
      action: 'set-permission',
      toolId: 'terminal.exec',
      permission: 'deny',
      expectedRevision: initial.revision,
    });
    expect(next.revision).toBe(2);
    expect(runtime.getEvents()).toEqual(['systemTools.load', 'systemTools.setPermission']);
  });

  it('validates before logging and leaves state unchanged on injected failure', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const store = new MockSystemToolsStore();
    const service = new MockSystemToolSettingsService(runtime, store);
    await expect(service.setPermission({
      action: 'set-permission',
      toolId: 'terminal.exec',
      permission: 'ask',
      expectedRevision: 0,
    })).rejects.toThrow('输入');
    expect(runtime.getEvents()).toEqual([]);
    runtime.injectError('systemTools.setPermission', new Error('private fixture payload'));
    await expect(service.setPermission({
      action: 'set-permission',
      toolId: 'terminal.exec',
      permission: 'deny',
      expectedRevision: 1,
    })).rejects.toThrow('private fixture payload');
    expect(store.readSystemTools().revision).toBe(1);
  });
});

