import { invoke } from '@tauri-apps/api/core';
import type { PipelineService, PipelineSummary, CreatePipelineParams } from '../shared/pipeline';
import { AppError } from '../shared/types';

/**
 * Tauri IPC 实现的 Pipeline 服务
 */
export class TauriPipelineService implements PipelineService {
  async queryActive(cwd: string): Promise<PipelineSummary[]> {
    try {
      return await invoke<PipelineSummary[]>('query_active_pipelines', { cwd });
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async create(params: CreatePipelineParams): Promise<PipelineSummary> {
    try {
      return await invoke<PipelineSummary>('request_new_pipeline', {
        cwd: params.cwd,
        taskSummary: params.taskSummary,
      });
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
