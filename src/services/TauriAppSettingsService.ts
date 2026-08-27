import { invoke } from '@tauri-apps/api/core';
import type { AppSettingsService } from '../contracts/AppSettingsService';
import type { AppSettingsMutationInput, AppSettingsSnapshot } from '../domain/appSettings';
import { mapAppSettingsSnapshotIpc } from '../adapters/tauri/mappers/appSettingsMapper';
import { AppError } from '../shared/types';

/**
 * 应用设置的真实路由（Task 10.1.1）：config DB application-scoped 单例聚合
 * （revision 乐观锁 + theme/effectiveTheme/language/general/about），
 * capabilities 随快照返回（adapter=tauri、persistence=config、
 * theme/language/general=persisted、about=real）。
 * loadSettings 走 `app_settings_load`；mutateSettings 走 `mutate_settings`，
 * caller-owned 输入经 closed DTO 投影后跨 IPC。
 */
export class TauriAppSettingsService implements AppSettingsService {
  async loadSettings(): Promise<AppSettingsSnapshot> {
    try {
      const response: unknown = await invoke('app_settings_load');
      return mapAppSettingsSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async mutateSettings(input: AppSettingsMutationInput): Promise<AppSettingsSnapshot> {
    try {
      const response: unknown = await invoke('mutate_settings', {
        input: projectAppSettingsMutation(input),
      });
      return mapAppSettingsSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}

/**
 * Closed projection of a caller-owned app settings mutation onto the declared
 * wire shape. Unknown properties (including any stray `secret` field) never
 * reach invoke, and only the fields required by the action are present.
 * `set-network` is the one action that legitimately carries a credential
 * (the proxy password); it is forwarded only for that action.
 */
function projectAppSettingsMutation(input: AppSettingsMutationInput): {
  action: AppSettingsMutationInput['action'];
  expectedRevision: number;
  theme?: string;
  language?: string;
  enabled?: boolean;
  mode?: string;
  url?: string;
  password?: string | null;
} {
  const base = {
    action: input.action,
    expectedRevision: input.expectedRevision,
  };
  switch (input.action) {
    case 'set-theme':
      return { ...base, theme: input.theme };
    case 'set-language':
      return { ...base, language: input.language };
    case 'set-restore-last-session':
    case 'set-desktop-notifications':
    case 'set-confirm-before-quit':
      return { ...base, enabled: input.enabled };
    case 'set-network':
      return { ...base, mode: input.mode, url: input.url, password: input.password };
    default:
      return assertNeverAppSettingsAction(input);
  }
}

function assertNeverAppSettingsAction(input: never): never {
  throw new AppError('UNSUPPORTED_OPERATION', 'App settings mutation action is unavailable');
}
