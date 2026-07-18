import type { HealthService } from '../contracts/HealthService';
import type { WorkspaceService } from '../contracts/WorkspaceService';
import type { PipelineService } from '../contracts/PipelineService';
import type { CapabilityService } from '../contracts/CapabilityService';
import type { PlatformPort } from '../contracts/PlatformPort';
import type { RuntimeConfig } from './runtimeConfig';
import { MockHealthService } from '../services/MockHealthService';
import { TauriHealthService } from '../services/TauriHealthService';
import { MockWorkspaceService } from '../services/MockWorkspaceService';
import { TauriWorkspaceService } from '../services/TauriWorkspaceService';
import { MockPipelineService } from '../services/MockPipelineService';
import { TauriPipelineService } from '../services/TauriPipelineService';
import { MockCapabilityService } from '../services/MockCapabilityService';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { TauriPlatformPort } from '../services/TauriPlatformPort';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';

export interface AppServices {
  health: HealthService;
  workspace: WorkspaceService;
  pipeline: PipelineService;
  capability: CapabilityService;
  platform: PlatformPort;
}

export function createAppServices(config: RuntimeConfig): AppServices {
  const isMock = (source: string) => source === 'mock';
  const hasMock = isMock(config.features.health) || isMock(config.features.workspace) || isMock(config.features.pipeline);
  const runtime = hasMock ? new ScenarioRuntime() : null;

  const healthService: HealthService = isMock(config.features.health)
    ? new MockHealthService(runtime!)
    : new TauriHealthService();

  const workspaceService: WorkspaceService = isMock(config.features.workspace)
    ? new MockWorkspaceService(runtime!)
    : new TauriWorkspaceService();

  const pipelineService: PipelineService = isMock(config.features.pipeline)
    ? new MockPipelineService(runtime!)
    : new TauriPipelineService();

  const capabilityService: CapabilityService = new MockCapabilityService(runtime!);

  const platformPort: PlatformPort = isMock(config.platform)
    ? new MockPlatformPort()
    : new TauriPlatformPort();

  return {
    health: healthService,
    workspace: workspaceService,
    pipeline: pipelineService,
    capability: capabilityService,
    platform: platformPort,
  };
}
