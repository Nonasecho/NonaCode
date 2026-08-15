import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/types';
import { mapHookSnapshotIpc, mapSystemToolSettingsSnapshotIpc } from './systemToolsMapper';

function systemToolsSnapshotPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    revision: 2,
    capabilities: {
      adapter: 'tauri',
      policy: 'session-only',
      execution: 'disabled',
      persistence: 'config',
      hostExecution: 'disabled',
      scope: 'application',
    },
    tools: [
      {
        id: 'workspace.inspect',
        label: '工作空间检查',
        description: '读取当前工作空间的结构与状态摘要。',
        category: 'workspace',
        capabilityExplanation: '记录该工具的权限策略；不读取真实目录或执行工作空间命令。',
        permission: 'allow-always',
      },
      {
        id: 'filesystem.read',
        label: '文件读取',
        description: '读取用户明确选择的文件内容。',
        category: 'filesystem',
        capabilityExplanation: '记录该工具的权限策略；不访问磁盘文件或返回文件内容。',
        permission: 'deny',
      },
      {
        id: 'filesystem.write',
        label: '文件写入',
        description: '写入或更新工作空间中的文件。',
        category: 'filesystem',
        capabilityExplanation: '记录该工具的权限策略；不写入文件、Git 或工作树。',
        permission: 'deny',
      },
      {
        id: 'terminal.exec',
        label: '终端执行',
        description: '请求在未来的受控终端中执行命令。',
        category: 'terminal',
        capabilityExplanation: '记录该工具的权限策略；不启动 shell、进程或后台任务。',
        permission: 'ask',
      },
      {
        id: 'network.request',
        label: '网络请求',
        description: '请求访问未来适配器允许的远程资源。',
        category: 'network',
        capabilityExplanation: '记录该工具的权限策略；不连接网络、发送请求或保存响应。',
        permission: 'deny',
      },
      {
        id: 'mcp.call',
        label: 'MCP 调用',
        description: '请求调用未来注册的 MCP 能力。',
        category: 'mcp',
        capabilityExplanation: '记录该工具的权限策略；不连接 Server、发现工具或执行调用。',
        permission: 'ask',
      },
    ],
    ...overrides,
  };
}

function mockSystemToolsSnapshotPayload(): Record<string, unknown> {
  const payload = systemToolsSnapshotPayload();
  return {
    ...payload,
    revision: 1,
    capabilities: {
      adapter: 'mock-scenario',
      policy: 'session-only',
      execution: 'disabled',
      persistence: 'session-only',
      hostExecution: 'disabled',
      scope: 'application',
    },
    tools: (payload.tools as Array<Record<string, unknown>>).map((tool, index) => (
      index === 0 ? { ...tool, permission: 'allow-always' } : tool
    )),
  };
}

function hookSnapshotPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    revision: 2,
    capabilities: {
      adapter: 'tauri',
      configuration: 'simulated',
      execution: 'disabled',
      persistence: 'config',
      registration: 'disabled',
      scope: 'application',
    },
    hooks: [
      {
        id: 'before-user-message',
        label: '用户消息前',
        event: 'before-user-message',
        description: '在接收用户消息前预留一个未来的生命周期边界。',
        capabilityExplanation: '只投影开关状态；不注册回调、拦截消息或修改 Composer。',
        enabled: true,
      },
      {
        id: 'before-tool-call',
        label: '工具调用前',
        event: 'before-tool-call',
        description: '在未来工具调用前预留一个可配置的 Hook 边界。',
        capabilityExplanation: '只投影开关状态；不运行脚本，也不改变 C06 approval。',
        enabled: true,
      },
      {
        id: 'after-tool-call',
        label: '工具调用后',
        event: 'after-tool-call',
        description: '在未来工具调用完成后预留一个生命周期边界。',
        capabilityExplanation: '只投影开关状态；不读取工具结果、不写入 transcript 或 queue。',
        enabled: true,
      },
      {
        id: 'after-assistant-response',
        label: '助手响应后',
        event: 'after-assistant-response',
        description: '在未来助手响应结束后预留一个生命周期边界。',
        capabilityExplanation: '只投影开关状态；不触发通知、后处理或后台任务。',
        enabled: true,
      },
    ],
    ...overrides,
  };
}

describe('systemToolsMapper', () => {
  it('maps a valid Tauri system tool settings snapshot to detached domain data', () => {
    const payload = systemToolsSnapshotPayload();
    const mapped = mapSystemToolSettingsSnapshotIpc(payload);

    expect(mapped).toEqual({
      revision: 2,
      capabilities: {
        adapter: 'tauri',
        policy: 'session-only',
        execution: 'disabled',
        persistence: 'config',
        hostExecution: 'disabled',
        scope: 'application',
      },
      tools: expect.arrayContaining([
        expect.objectContaining({ id: 'filesystem.read', permission: 'deny' }),
      ]),
    });
    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.tools).not.toBe(payload.tools);
  });

  it('maps a valid Mock variant with session-only persistence', () => {
    const payload = mockSystemToolsSnapshotPayload();
    const mapped = mapSystemToolSettingsSnapshotIpc(payload);

    expect(mapped).toMatchObject({
      revision: 1,
      capabilities: { adapter: 'mock-scenario', persistence: 'session-only' },
    });
  });

  it('maps a valid Hook snapshot with an enabled after-assistant-response', () => {
    const payload = hookSnapshotPayload();
    const mapped = mapHookSnapshotIpc(payload);

    expect(mapped).toEqual({
      revision: 2,
      capabilities: {
        adapter: 'tauri',
        configuration: 'simulated',
        execution: 'disabled',
        persistence: 'config',
        registration: 'disabled',
        scope: 'application',
      },
      hooks: expect.arrayContaining([
        expect.objectContaining({ id: 'after-assistant-response', enabled: true }),
      ]),
    });
    expect(mapped).not.toBe(payload);
    expect(mapped.hooks).not.toBe(payload.hooks);
  });

  it('rejects missing, wrong scalar, or wrong nullability fields', () => {
    expect(() => mapSystemToolSettingsSnapshotIpc({ ...systemToolsSnapshotPayload(), revision: 'two' }))
      .toThrowError(AppError);
    expect(() => mapSystemToolSettingsSnapshotIpc({ ...systemToolsSnapshotPayload(), tools: null }))
      .toThrowError(AppError);
    const payload = systemToolsSnapshotPayload() as { tools: Array<Record<string, unknown>> };
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...payload,
      tools: [{ ...payload.tools[0], label: 42 }],
    })).toThrowError(AppError);
    const hooks = hookSnapshotPayload() as { hooks: Array<Record<string, unknown>> };
    expect(() => mapHookSnapshotIpc({
      ...hooks,
      hooks: [{ ...hooks.hooks[0], enabled: 'yes' }],
    })).toThrowError(AppError);
  });

  it('rejects invalid capability enums, permissions, and categories', () => {
    const tools = systemToolsSnapshotPayload() as {
      capabilities: Record<string, unknown>;
      tools: Array<Record<string, unknown>>;
    };
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...tools,
      capabilities: { ...tools.capabilities, adapter: 'wasm' },
    })).toThrowError(AppError);
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...tools,
      capabilities: { ...tools.capabilities, persistence: 'disk' },
    })).toThrowError(AppError);
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...tools,
      capabilities: { ...tools.capabilities, hostExecution: 'enabled' },
    })).toThrowError(AppError);
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...tools,
      tools: [{ ...tools.tools[1], permission: 'maybe' }],
    })).toThrowError(AppError);
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...tools,
      tools: [{ ...tools.tools[0], category: 'database' }],
    })).toThrowError(AppError);
    const hooks = hookSnapshotPayload() as {
      capabilities: Record<string, unknown>;
      hooks: Array<Record<string, unknown>>;
    };
    expect(() => mapHookSnapshotIpc({
      ...hooks,
      capabilities: { ...hooks.capabilities, registration: 'enabled' },
    })).toThrowError(AppError);
    expect(() => mapHookSnapshotIpc({
      ...hooks,
      capabilities: { ...hooks.capabilities, configuration: 'real' },
    })).toThrowError(AppError);
  });

  it('rejects domain-inconsistent catalogs', () => {
    const payload = systemToolsSnapshotPayload() as { tools: Array<Record<string, unknown>> };
    // Missing entries fail the catalog completeness rule.
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...payload,
      tools: payload.tools.slice(0, 5),
    })).toThrowError(AppError);
    // A reordered catalog fails the ordering rule.
    expect(() => mapSystemToolSettingsSnapshotIpc({
      ...payload,
      tools: [payload.tools[1], payload.tools[0], ...payload.tools.slice(2)],
    })).toThrowError(AppError);
    // A Hook whose event does not match its id fails the correspondence rule.
    const hooks = hookSnapshotPayload() as { hooks: Array<Record<string, unknown>> };
    expect(() => mapHookSnapshotIpc({
      ...hooks,
      hooks: hooks.hooks.map((hook, index) => (
        index === 0 ? { ...hook, event: 'after-tool-call' } : hook
      )),
    })).toThrowError(AppError);
  });
});
