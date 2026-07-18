import { invoke } from '@tauri-apps/api/core';
import type { PipelineService } from '../contracts/PipelineService';
import type { CreatePipelineInput, PipelineSummary } from '../domain/pipeline';
import type {
  CreatePipelineIpcArgs,
  PipelineSummaryIpcDto,
  QueryActivePipelinesIpcArgs,
} from '../adapters/tauri/ipc/pipeline';
import {
  mapPipelineSummaryIpc,
  mapPipelineSummaryListIpc,
} from '../adapters/tauri/mappers/pipelineMapper';
import { AppError } from '../shared/types';

export class TauriPipelineService implements PipelineService {
  async queryActive(cwd: string): Promise<PipelineSummary[]> {
    try {
      const args: QueryActivePipelinesIpcArgs = { cwd };
      const response = await invoke<PipelineSummaryIpcDto[]>('query_active_pipelines', args);
      return mapPipelineSummaryListIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async create(input: CreatePipelineInput): Promise<PipelineSummary> {
    try {
      const args: CreatePipelineIpcArgs = {
        cwd: input.cwd,
        taskSummary: input.taskSummary,
      };
      const response = await invoke<PipelineSummaryIpcDto>('request_new_pipeline', args);
      return mapPipelineSummaryIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
