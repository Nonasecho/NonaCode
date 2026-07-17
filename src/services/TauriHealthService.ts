import { invoke } from '@tauri-apps/api/core';
import type { HealthService, HealthStatus } from '../shared/health';
import { AppError } from '../shared/types';

/**
 * Tauri IPC 实现的健康检查服务
 */
export class TauriHealthService implements HealthService {
  async check(): Promise<HealthStatus> {
    try {
      return await invoke<HealthStatus>('health_check');
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
