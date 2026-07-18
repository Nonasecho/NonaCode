import type { HealthStatus } from '../domain/health';

export interface HealthService {
  check(): Promise<HealthStatus>;
}
