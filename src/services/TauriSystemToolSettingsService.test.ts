import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriSystemToolSettingsService } from './TauriSystemToolSettingsService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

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
      { id: 'workspace.inspect', label: '工作空间检查', description: '读取当前工作空间的结构与状态摘要。', category: 'workspace', capabilityExplanation: '记录该工具的权限策略；不读取真实目录或执行工作空间命令。', permission: 'allow-always' },
      { id: 'filesystem.read', label: '文件读取', description: '读取用户明确选择的文件内容。', category: 'filesystem', capabilityExplanation: '记录该工具的权限策略；不访问磁盘文件或返回文件内容。', permission: 'deny' },
      { id: 'filesystem.write', label: '文件写入', description: '写入或更新工作空间中的文件。', category: 'filesystem', capabilityExplanation: '记录该工具的权限策略；不写入文件、Git 或工作树。', permission: 'deny' },
      { id: 'terminal.exec', label: '终端执行', description: '请求在未来的受控终端中执行命令。', category: 'terminal', capabilityExplanation: '记录该工具的权限策略；不启动 shell、进程或后台任务。', permission: 'ask' },
      { id: 'network.request', label: '网络请求', description: '请求访问未来适配器允许的远程资源。', category: 'network', capabilityExplanation: '记录该工具的权限策略；不连接网络、发送请求或保存响应。', permission: 'deny' },
      { id: 'mcp.call', label: 'MCP 调用', description: '请求调用未来注册的 MCP 能力。', category: 'mcp', capabilityExplanation: '记录该工具的权限策略；不连接 Server、发现工具或执行调用。', permission: 'ask' },
    ],
    ...overrides,
  };
}

describe('TauriSystemToolSettingsService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('invokes the exact system tool settings commands with camelCase arguments', async () => {
    const service = new TauriSystemToolSettingsService();
    invokeMock
      .mockResolvedValueOnce(systemToolsSnapshotPayload())
      .mockResolvedValueOnce(systemToolsSnapshotPayload())
      .mockResolvedValueOnce(systemToolsSnapshotPayload());

    await service.load();
    await service.setPermission({
      action: 'set-permission',
      toolId: 'filesystem.read',
      permission: 'deny',
      expectedRevision: 1,
    });
    await service.reset({ action: 'reset', expectedRevision: 2 });

    expect(invokeMock.mock.calls).toEqual([
      ['system_tool_settings_load'],
      ['system_tool_settings_set_permission', {
        input: { action: 'set-permission', expectedRevision: 1, toolId: 'filesystem.read', permission: 'deny' },
      }],
      ['system_tool_settings_reset', { input: { action: 'reset', expectedRevision: 2 } }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = systemToolsSnapshotPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriSystemToolSettingsService().load();

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.tools).not.toBe(payload.tools);
  });

  it('closes the request DTOs against hostile extra fields including secrets', async () => {
    invokeMock.mockResolvedValueOnce(systemToolsSnapshotPayload()).mockResolvedValueOnce(systemToolsSnapshotPayload());

    const service = new TauriSystemToolSettingsService();
    await service.setPermission({
      action: 'set-permission',
      toolId: 'terminal.exec',
      permission: 'deny',
      expectedRevision: 1,
      secret: 'system-tool-secret-must-not-cross-ipc',
    } as never);
    await service.reset({
      action: 'reset',
      expectedRevision: 2,
      secret: 'reset-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'system_tool_settings_set_permission',
      { input: { action: 'set-permission', expectedRevision: 1, toolId: 'terminal.exec', permission: 'deny' } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'system_tool_settings_reset',
      { input: { action: 'reset', expectedRevision: 2 } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code for structured failures and normalizes the rest to IPC_ERROR', async () => {
    const service = new TauriSystemToolSettingsService();

    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'expectedRevision' },
    });
    const structured = await service.setPermission({
      action: 'set-permission',
      toolId: 'filesystem.read',
      permission: 'deny',
      expectedRevision: 7,
    }).catch((cause: unknown) => cause);
    expect(structured).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'expectedRevision' },
    });

    invokeMock.mockRejectedValueOnce('legacy system tool failure');
    const legacy = await service.load().catch((cause: unknown) => cause);
    expect(legacy).toMatchObject({ code: 'IPC_ERROR', message: 'legacy system tool failure' });

    invokeMock.mockResolvedValueOnce({ ...systemToolsSnapshotPayload(), revision: 'one' });
    const mapper = await service.load().catch((cause: unknown) => cause);
    expect(mapper).toMatchObject({ code: 'IPC_ERROR' });
  });
});
