import type { HealthService } from '../contracts/HealthService';
import type { HealthStatus } from '../domain/health';
import type { HealthStatusIpcDto } from '../adapters/tauri/ipc/health';
import { mapHealthStatusIpc } from '../adapters/tauri/mappers/healthMapper';
import { invokeAndMap } from '../adapters/tauri/invokeAndMap';

export class TauriHealthService implements HealthService {
  async check(): Promise<HealthStatus> {
    return invokeAndMap<HealthStatusIpcDto, HealthStatus>('health_check', mapHealthStatusIpc);
  }
}
