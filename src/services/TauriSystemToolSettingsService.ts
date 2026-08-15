import { invoke } from '@tauri-apps/api/core';
import type { SystemToolSettingsService } from '../contracts/SystemToolSettingsService';
import type {
  ResetSystemToolSettingsInput,
  SetSystemToolPermissionInput,
  SystemToolSettingsMutationInput,
  SystemToolSettingsSnapshot,
} from '../domain/systemTools';
import { mapSystemToolSettingsSnapshotIpc } from '../adapters/tauri/mappers/systemToolsMapper';
import { AppError } from '../shared/types';

/**
 * 系统工具权限设置的真实路由（Task 9.3.1）：config DB application-scoped
 * 单例聚合（revision 乐观锁 + 6 条权限目录），capabilities 随快照返回
 * （adapter=tauri、persistence=config、execution/hostExecution=disabled）。
 * load 走 `system_tool_settings_load`；setPermission/reset 走
 * `system_tool_settings_set_permission`/`system_tool_settings_reset`，
 * caller-owned 输入经 closed DTO 投影后跨 IPC。
 */
export class TauriSystemToolSettingsService implements SystemToolSettingsService {
  async load(): Promise<SystemToolSettingsSnapshot> {
    try {
      const response: unknown = await invoke('system_tool_settings_load');
      return mapSystemToolSettingsSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async setPermission(input: SetSystemToolPermissionInput): Promise<SystemToolSettingsSnapshot> {
    return this.mutate('system_tool_settings_set_permission', input);
  }

  async reset(input: ResetSystemToolSettingsInput): Promise<SystemToolSettingsSnapshot> {
    return this.mutate('system_tool_settings_reset', input);
  }

  private async mutate(
    command: string,
    input: SystemToolSettingsMutationInput,
  ): Promise<SystemToolSettingsSnapshot> {
    try {
      const response: unknown = await invoke(command, {
        input: projectSystemToolSettingsMutation(input),
      });
      return mapSystemToolSettingsSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}

/**
 * Closed projection of a caller-owned system tool settings mutation onto the
 * declared wire shape. Unknown properties (including any stray `secret` field)
 * never reach invoke, and only the fields required by the action are present.
 */
function projectSystemToolSettingsMutation(
  input: SystemToolSettingsMutationInput,
): {
  action: string;
  expectedRevision: number;
  toolId?: string;
  permission?: string;
} {
  const base = {
    action: input.action,
    expectedRevision: input.expectedRevision,
  };
  switch (input.action) {
    case 'set-permission':
      return { ...base, toolId: input.toolId, permission: input.permission };
    case 'reset':
      return base;
    default:
      return assertNeverSystemToolAction(input);
  }
}

function assertNeverSystemToolAction(input: never): never {
  throw new AppError('UNSUPPORTED_OPERATION', 'System tool settings mutation action is unavailable');
}
