import { describe, expect, it } from 'vitest';

import { MockSystemToolsStore } from '../mocks/MockSystemToolsStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockHookService } from './MockHookService';

describe('MockHookService', () => {
  it('loads, toggles, and resets Hooks with independent operation events', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const service = new MockHookService(runtime, new MockSystemToolsStore());
    const initial = await service.load();
    const toggled = await service.setEnabled({
      action: 'set-enabled',
      hookId: 'after-assistant-response',
      enabled: true,
      expectedRevision: initial.revision,
    });
    const reset = await service.reset({ action: 'reset', expectedRevision: toggled.revision });
    expect(reset.revision).toBe(3);
    expect(reset.hooks.at(-1)?.enabled).toBe(false);
    expect(runtime.getEvents()).toEqual(['hooks.load', 'hooks.setEnabled', 'hooks.reset']);
  });

  it('does not log malformed Hook mutations', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const service = new MockHookService(runtime, new MockSystemToolsStore());
    await expect(service.setEnabled({
      action: 'set-enabled',
      hookId: 'before-tool-call',
      enabled: true,
      expectedRevision: 0,
    })).rejects.toThrow('输入');
    expect(runtime.getEvents()).toEqual([]);
  });

  it('rolls back an injected Hook failure without exposing business data in events', async () => {
    const runtime = new ScenarioRuntime({ delayMs: 0 });
    const store = new MockSystemToolsStore();
    const service = new MockHookService(runtime, store);
    const before = store.readHooks();
    runtime.injectError('hooks.setEnabled', new Error('private hook payload'));

    await expect(service.setEnabled({
      action: 'set-enabled',
      hookId: 'after-assistant-response',
      enabled: true,
      expectedRevision: before.revision,
    })).rejects.toThrow('private hook payload');

    expect(store.readHooks()).toEqual(before);
    expect(runtime.getEvents()).toEqual(['hooks.setEnabled']);
  });
});
