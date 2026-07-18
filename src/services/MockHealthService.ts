import type { HealthService } from '../contracts/HealthService';
import type { HealthStatus } from '../domain/health';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { healthFixture } from '../mocks/fixtures/healthFixture';

export class MockHealthService implements HealthService {
  constructor(private readonly runtime: ScenarioRuntimeLike) {}

  async check(): Promise<HealthStatus> {
    this.runtime.logEvent('health.check');
    this.runtime.maybeThrow('health.check');
    await this.runtime.delay(100);

    return { ...healthFixture };
  }
}
