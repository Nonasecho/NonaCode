import { invoke } from '@tauri-apps/api/core';
import type { HookService } from '../contracts/HookService';
import type {
  HookSettingsMutationInput,
  HookSnapshot,
  ResetHooksInput,
  SetHookEnabledInput,
} from '../domain/systemTools';
import { mapHookSnapshotIpc } from '../adapters/tauri/mappers/systemToolsMapper';
import { AppError } from '../shared/types';

/**
 * Hook enablement 的真实路由（Task 9.3.1）：config DB application-scoped 单例
 * 聚合（独立 revision 乐观锁 + 4 条 enablement 目录），capabilities 随快照
 * 返回（adapter=tauri、persistence=config、execution/registration=disabled）。
 * load 走 `hook_settings_load`；setEnabled/reset 走
 * `hook_settings_set_enabled`/`hook_settings_reset`，caller-owned 输入经
 * closed DTO 投影后跨 IPC。hook enablement 只是配置记录，不注册或运行任何
 * 真实 Hook（registration 保持 disabled，契约外无脚本执行方法）。
 */
export class TauriHookService implements HookService {
  async load(): Promise<HookSnapshot> {
    try {
      const response: unknown = await invoke('hook_settings_load');
      return mapHookSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async setEnabled(input: SetHookEnabledInput): Promise<HookSnapshot> {
    return this.mutate('hook_settings_set_enabled', input);
  }

  async reset(input: ResetHooksInput): Promise<HookSnapshot> {
    return this.mutate('hook_settings_reset', input);
  }

  private async mutate(
    command: string,
    input: HookSettingsMutationInput,
  ): Promise<HookSnapshot> {
    try {
      const response: unknown = await invoke(command, {
        input: projectHookSettingsMutation(input),
      });
      return mapHookSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}

/**
 * Closed projection of a caller-owned Hook settings mutation onto the declared
 * wire shape. Unknown properties (including any stray `secret` field) never
 * reach invoke, and only the fields required by the action are present.
 */
function projectHookSettingsMutation(
  input: HookSettingsMutationInput,
): {
  action: string;
  expectedRevision: number;
  hookId?: string;
  enabled?: boolean;
} {
  const base = {
    action: input.action,
    expectedRevision: input.expectedRevision,
  };
  switch (input.action) {
    case 'set-enabled':
      return { ...base, hookId: input.hookId, enabled: input.enabled };
    case 'reset':
      return base;
    default:
      return assertNeverHookAction(input);
  }
}

function assertNeverHookAction(input: never): never {
  throw new AppError('UNSUPPORTED_OPERATION', 'Hook settings mutation action is unavailable');
}
