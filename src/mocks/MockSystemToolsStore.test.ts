import { describe, expect, it } from 'vitest';

import { AppError } from '../shared/types';
import { MockSystemToolsStore } from './MockSystemToolsStore';

describe('MockSystemToolsStore', () => {
  it('keeps independent revisions and applies permission/Hook mutations atomically', () => {
    const store = new MockSystemToolsStore();
    const initialTools = store.readSystemTools();
    const initialHooks = store.readHooks();
    const changedTools = store.mutateSystemTools({
      action: 'set-permission',
      toolId: 'filesystem.write',
      permission: 'allow-always',
      expectedRevision: initialTools.revision,
    });
    const changedHooks = store.mutateHooks({
      action: 'set-enabled',
      hookId: 'after-assistant-response',
      enabled: true,
      expectedRevision: initialHooks.revision,
    });

    expect(changedTools.revision).toBe(2);
    expect(changedHooks.revision).toBe(2);
    expect(store.readSystemTools().tools.find((tool) => tool.id === 'filesystem.write')?.permission)
      .toBe('allow-always');
    expect(store.readHooks().hooks.find((hook) => hook.id === 'after-assistant-response')?.enabled)
      .toBe(true);
  });

  it('rejects stale inputs without changing the canonical snapshots', () => {
    const store = new MockSystemToolsStore();
    store.mutateSystemTools({ action: 'set-permission', toolId: 'mcp.call', permission: 'deny', expectedRevision: 1 });
    expect(() => store.mutateSystemTools({
      action: 'set-permission',
      toolId: 'mcp.call',
      permission: 'allow-always',
      expectedRevision: 1,
    })).toThrow(AppError);
    expect(store.readSystemTools().tools.find((tool) => tool.id === 'mcp.call')?.permission).toBe('deny');
  });

  it('resets one domain in one revision while preserving the other domain', () => {
    const store = new MockSystemToolsStore();
    store.mutateSystemTools({ action: 'set-permission', toolId: 'filesystem.read', permission: 'deny', expectedRevision: 1 });
    store.mutateHooks({ action: 'set-enabled', hookId: 'before-user-message', enabled: false, expectedRevision: 1 });
    const reset = store.mutateSystemTools({ action: 'reset', expectedRevision: 2 });
    expect(reset.revision).toBe(3);
    expect(reset.tools.find((tool) => tool.id === 'filesystem.read')?.permission).toBe('ask');
    expect(store.readHooks().hooks.find((hook) => hook.id === 'before-user-message')?.enabled).toBe(false);
  });

  it('returns deep detached clones', () => {
    const store = new MockSystemToolsStore();
    const tools = store.readSystemTools();
    const hooks = store.readHooks();
    const mutatedTools = store.mutateSystemTools({
      action: 'set-permission',
      toolId: 'mcp.call',
      permission: 'deny',
      expectedRevision: 1,
    });
    const mutatedHooks = store.mutateHooks({
      action: 'set-enabled',
      hookId: 'after-assistant-response',
      enabled: true,
      expectedRevision: 1,
    });
    tools.tools[0].description = 'changed';
    hooks.hooks[0].description = 'changed';
    mutatedTools.tools[0].description = 'changed mutation result';
    mutatedHooks.hooks[0].description = 'changed mutation result';
    expect(store.readSystemTools().tools[0].description).not.toBe('changed');
    expect(store.readHooks().hooks[0].description).not.toBe('changed');
    expect(store.readSystemTools().tools[0].description).not.toBe('changed mutation result');
    expect(store.readHooks().hooks[0].description).not.toBe('changed mutation result');
  });
});
