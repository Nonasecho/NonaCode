import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriHookService } from './TauriHookService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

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
      { id: 'before-user-message', label: '用户消息前', event: 'before-user-message', description: '在接收用户消息前预留一个未来的生命周期边界。', capabilityExplanation: '只投影开关状态；不注册回调、拦截消息或修改 Composer。', enabled: true },
      { id: 'before-tool-call', label: '工具调用前', event: 'before-tool-call', description: '在未来工具调用前预留一个可配置的 Hook 边界。', capabilityExplanation: '只投影开关状态；不运行脚本，也不改变 C06 approval。', enabled: true },
      { id: 'after-tool-call', label: '工具调用后', event: 'after-tool-call', description: '在未来工具调用完成后预留一个生命周期边界。', capabilityExplanation: '只投影开关状态；不读取工具结果、不写入 transcript 或 queue。', enabled: true },
      { id: 'after-assistant-response', label: '助手响应后', event: 'after-assistant-response', description: '在未来助手响应结束后预留一个生命周期边界。', capabilityExplanation: '只投影开关状态；不触发通知、后处理或后台任务。', enabled: true },
    ],
    ...overrides,
  };
}

describe('TauriHookService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('invokes the exact Hook settings commands with camelCase arguments', async () => {
    const service = new TauriHookService();
    invokeMock
      .mockResolvedValueOnce(hookSnapshotPayload())
      .mockResolvedValueOnce(hookSnapshotPayload())
      .mockResolvedValueOnce(hookSnapshotPayload());

    await service.load();
    await service.setEnabled({
      action: 'set-enabled',
      hookId: 'after-assistant-response',
      enabled: true,
      expectedRevision: 1,
    });
    await service.reset({ action: 'reset', expectedRevision: 2 });

    expect(invokeMock.mock.calls).toEqual([
      ['hook_settings_load'],
      ['hook_settings_set_enabled', {
        input: { action: 'set-enabled', expectedRevision: 1, hookId: 'after-assistant-response', enabled: true },
      }],
      ['hook_settings_reset', { input: { action: 'reset', expectedRevision: 2 } }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = hookSnapshotPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriHookService().load();

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.hooks).not.toBe(payload.hooks);
  });

  it('closes the request DTOs against hostile extra fields including secrets', async () => {
    invokeMock.mockResolvedValueOnce(hookSnapshotPayload()).mockResolvedValueOnce(hookSnapshotPayload());

    const service = new TauriHookService();
    await service.setEnabled({
      action: 'set-enabled',
      hookId: 'before-tool-call',
      enabled: false,
      expectedRevision: 1,
      secret: 'hook-secret-must-not-cross-ipc',
    } as never);
    await service.reset({
      action: 'reset',
      expectedRevision: 2,
      secret: 'reset-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'hook_settings_set_enabled',
      { input: { action: 'set-enabled', expectedRevision: 1, hookId: 'before-tool-call', enabled: false } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'hook_settings_reset',
      { input: { action: 'reset', expectedRevision: 2 } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code for structured failures and normalizes the rest to IPC_ERROR', async () => {
    const service = new TauriHookService();

    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'enabled' },
    });
    const structured = await service.setEnabled({
      action: 'set-enabled',
      hookId: 'after-tool-call',
      enabled: true,
      expectedRevision: 7,
    }).catch((cause: unknown) => cause);
    expect(structured).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Command input is invalid',
      context: { field: 'enabled' },
    });

    invokeMock.mockRejectedValueOnce('legacy Hook failure');
    const legacy = await service.load().catch((cause: unknown) => cause);
    expect(legacy).toMatchObject({ code: 'IPC_ERROR', message: 'legacy Hook failure' });

    invokeMock.mockResolvedValueOnce({ ...hookSnapshotPayload(), revision: 'one' });
    const mapper = await service.load().catch((cause: unknown) => cause);
    expect(mapper).toMatchObject({ code: 'IPC_ERROR' });
  });
});
