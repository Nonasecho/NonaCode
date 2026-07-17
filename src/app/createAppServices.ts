/**
 * 应用服务容器
 * 
 * 统一管理所有领域服务实例，在应用启动时装配
 */

import type { HealthService } from '../shared/health';
import type { WorkspaceService } from '../shared/workspace';
import type { PipelineService } from '../shared/pipeline';
import type { RuntimeConfig } from './runtimeConfig';
import { MockHealthService } from '../services/MockHealthService';
import { TauriHealthService } from '../services/TauriHealthService';
import { MockWorkspaceService } from '../services/MockWorkspaceService';
import { TauriWorkspaceService } from '../services/TauriWorkspaceService';
import { MockPipelineService } from '../services/MockPipelineService';
import { TauriPipelineService } from '../services/TauriPipelineService';

export interface AppServices {
  health: HealthService;
  workspace: WorkspaceService;
  pipeline: PipelineService;
}

/**
 * 创建应用服务实例
 * 
 * 根据运行时配置选择对应的实现：
 * - 'tauri': 调用 Tauri IPC 后端
 * - 'mock': 使用浏览器内存 Mock 实现
 * 
 * @param config 运行时配置
 * @returns 服务容器
 */
export function createAppServices(config: RuntimeConfig): AppServices {
  const healthService: HealthService =
    config.features.health === 'tauri' ? new TauriHealthService() : new MockHealthService();

  const workspaceService: WorkspaceService =
    config.features.workspace === 'tauri' ? new TauriWorkspaceService() : new MockWorkspaceService();

  const pipelineService: PipelineService =
    config.features.pipeline === 'tauri' ? new TauriPipelineService() : new MockPipelineService();

  return {
    health: healthService,
    workspace: workspaceService,
    pipeline: pipelineService,
  };
}
