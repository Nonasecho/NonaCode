import { describe, expect, it, vi } from 'vitest';

import type { HookService } from '../../contracts/HookService';
import type { SystemToolSettingsService } from '../../contracts/SystemToolSettingsService';
import { createHookSnapshotFixture, createSystemToolSettingsFixture } from '../../mocks/fixtures/systemToolsFixtures';
import { SystemToolsController } from './SystemToolsController';

describe('SystemToolsController', () => {
  it('validates detached complete results and mutation correspondence', async () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();
    const systemToolSettingsService: SystemToolSettingsService = {
      load: vi.fn().mockResolvedValue(tools),
      setPermission: vi.fn().mockResolvedValue({
        ...tools,
        revision: 2,
        tools: tools.tools.map((tool) => tool.id === 'mcp.call' ? { ...tool, permission: 'deny' } : { ...tool }),
      }),
      reset: vi.fn().mockResolvedValue({ ...tools, revision: 2 }),
    };
    const hookService: HookService = {
      load: vi.fn().mockResolvedValue(hooks),
      setEnabled: vi.fn().mockResolvedValue({
        ...hooks,
        revision: 2,
        hooks: hooks.hooks.map((hook) => hook.id === 'before-tool-call' ? { ...hook, enabled: false } : { ...hook }),
      }),
      reset: vi.fn().mockResolvedValue({ ...hooks, revision: 2 }),
    };
    const controller = new SystemToolsController(systemToolSettingsService, hookService);
    const loaded = await controller.loadSystemTools();
    const loadedHooks = await controller.loadHooks();
    loaded!.tools[0].label = 'changed';
    expect(tools.tools[0].label).not.toBe('changed');
    expect(loadedHooks).toMatchObject({ revision: 1 });
    expect(await controller.setSystemToolPermission({
      action: 'set-permission',
      toolId: 'mcp.call',
      permission: 'deny',
      expectedRevision: 1,
    })).toMatchObject({ revision: 2 });
    expect(await controller.setHookEnabled({
      action: 'set-enabled',
      hookId: 'before-tool-call',
      enabled: false,
      expectedRevision: 1,
    })).toMatchObject({ revision: 2 });
  });

  it('rejects malformed service snapshots and mismatched revisions', async () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();
    const controller = new SystemToolsController(
      {
        load: vi.fn().mockResolvedValue({ ...tools, tools: tools.tools.slice(0, -1) }),
        setPermission: vi.fn().mockResolvedValue({ ...tools, revision: 8 }),
        reset: vi.fn().mockResolvedValue({ ...tools, revision: 2 }),
      },
      {
        load: vi.fn().mockResolvedValue(hooks),
        setEnabled: vi.fn(),
        reset: vi.fn(),
      },
    );
    await expect(controller.loadSystemTools()).rejects.toThrow('目录');
    await expect(controller.setSystemToolPermission({
      action: 'set-permission',
      toolId: 'mcp.call',
      permission: 'deny',
      expectedRevision: 1,
    })).rejects.toThrow('版本');
  });

  it('suppresses obsolete reads and cancels all four epochs', async () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();
    const resolveTools: Array<(value: typeof tools) => void> = [];
    let resolveHooks!: (value: typeof hooks) => void;
    let resolveToolMutation!: (value: typeof tools) => void;
    let resolveHookMutation!: (value: typeof hooks) => void;
    const controller = new SystemToolsController(
      {
        load: () => new Promise((resolve) => { resolveTools.push(resolve); }),
        setPermission: () => new Promise((resolve) => { resolveToolMutation = resolve; }),
        reset: vi.fn(),
      },
      {
        load: () => new Promise((resolve) => { resolveHooks = resolve; }),
        setEnabled: () => new Promise((resolve) => { resolveHookMutation = resolve; }),
        reset: vi.fn(),
      },
    );
    const firstTools = controller.loadSystemTools();
    const secondTools = controller.loadSystemTools();
    const hooksRead = controller.loadHooks();
    controller.cancelAll();
    resolveTools.forEach((resolve) => resolve(tools));
    resolveHooks(hooks);
    await expect(firstTools).resolves.toBeNull();
    await expect(secondTools).resolves.toBeNull();
    await expect(hooksRead).resolves.toBeNull();

    const toolMutation = controller.setSystemToolPermission({
      action: 'set-permission',
      toolId: 'mcp.call',
      permission: 'deny',
      expectedRevision: 1,
    });
    const hookMutation = controller.setHookEnabled({
      action: 'set-enabled',
      hookId: 'before-tool-call',
      enabled: false,
      expectedRevision: 1,
    });
    controller.cancelAll();
    resolveToolMutation({
      ...tools,
      revision: 2,
      tools: tools.tools.map((tool) => tool.id === 'mcp.call'
        ? { ...tool, permission: 'deny' }
        : { ...tool }),
    });
    resolveHookMutation({
      ...hooks,
      revision: 2,
      hooks: hooks.hooks.map((hook) => hook.id === 'before-tool-call'
        ? { ...hook, enabled: false }
        : { ...hook }),
    });
    await expect(toolMutation).resolves.toBeNull();
    await expect(hookMutation).resolves.toBeNull();
  });
});
