import { invoke } from '@tauri-apps/api/core';
import type { HealthService } from '../contracts/HealthService';
import type { HealthStatus } from '../domain/health';
import type { HealthStatusIpcDto } from '../adapters/tauri/ipc/health';
import { mapHealthStatusIpc } from '../adapters/tauri/mappers/healthMapper';
import { AppError } from '../shared/types';

export class TauriHealthService implements HealthService {
  async check(): Promise<HealthStatus> {
    try {
      const response = await invoke<HealthStatusIpcDto>('health_check');
      return mapHealthStatusIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
