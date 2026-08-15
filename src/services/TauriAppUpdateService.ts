import { invoke } from '@tauri-apps/api/core';
import type { AppUpdateService } from '../contracts/AppUpdateService';
import type { AppUpdateCommandInput, AppUpdateSnapshot } from '../domain/appSettings';
import { mapAppUpdateSnapshotIpc } from '../adapters/tauri/mappers/appUpdateMapper';
import { AppError } from '../shared/types';

/**
 * 应用更新的真实路由（Task 10.2.1）：与 appSettings 共享同一 Rust store
 * （config DB application-scoped 单例，updates 块独立 revision 乐观锁），
 * capabilities 随快照返回（adapter=tauri、persistence=config、check/download=
 * simulated——无网络、无签名校验、无安装/重启）。
 * loadUpdate 走 `app_update_load`；checkForUpdates 走 `check_for_updates`；
 * downloadUpdate 走 `download_update`；caller-owned 输入经 closed DTO 投影后
 * 跨 IPC。
 */
export class TauriAppUpdateService implements AppUpdateService {
  async loadUpdate(): Promise<AppUpdateSnapshot> {
    try {
      const response: unknown = await invoke('app_update_load');
      return mapAppUpdateSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async checkForUpdates(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot> {
    try {
      const response: unknown = await invoke('check_for_updates', {
        input: projectAppUpdateCommand(input),
      });
      return mapAppUpdateSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async downloadUpdate(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot> {
    try {
      const response: unknown = await invoke('download_update', {
        input: projectAppUpdateCommand(input),
      });
      return mapAppUpdateSnapshotIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}

/**
 * Closed projection of a caller-owned app update command onto the declared
 * wire shape. Unknown properties (including any stray `secret`/`sourceText`
 * field) never reach invoke.
 */
function projectAppUpdateCommand(input: AppUpdateCommandInput): {
  expectedRevision: number;
} {
  return { expectedRevision: input.expectedRevision };
}
