import { invoke } from '@tauri-apps/api/core';
import type { PipelineService } from '../contracts/PipelineService';
import type {
  CreatePipelineInput,
  PipelineCapabilities,
  PipelineDetail,
  PipelineLifecycleMutationInput,
  PipelineLifecycleMutationResult,
  PipelineLifecycleScopeInput,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../domain/pipeline';
import type {
  AppendStageEntryIpcArgs,
  CreatePipelineIpcArgs,
  PipelineDetailIpcDto,
  PipelineSummaryIpcDto,
  QueryActivePipelinesIpcArgs,
  QueryPipelineDetailIpcArgs,
  StartPipelineIpcArgs,
} from '../adapters/tauri/ipc/pipeline';
import {
  mapPipelineDetailIpc,
  mapPipelineSummaryListIpc,
} from '../adapters/tauri/mappers/pipelineMapper';
import { AppError } from '../shared/types';

export class TauriPipelineService implements PipelineService {
  readonly capabilities: PipelineCapabilities = {
    source: 'tauri-ledger',
    execution: 'unavailable',
    detail: 'ledger',
    lifecycleMutations: 'unavailable',
  };

  async queryActive(cwd: string): Promise<PipelineSummary[]> {
    try {
      const args: QueryActivePipelinesIpcArgs = { cwd };
      const response = await invoke<PipelineSummaryIpcDto[]>('query_active_pipelines', args);
      return mapPipelineSummaryListIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async queryDetail(pipelineId: string): Promise<PipelineDetail> {
    try {
      const args: QueryPipelineDetailIpcArgs = { pipelineId };
      const response = await invoke<PipelineDetailIpcDto>('query_pipeline_detail', args);
      return mapPipelineDetailIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async queryLifecycle(_input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot> {
    throw AppError.unsupported('pipeline lifecycle query');
  }

  async mutateLifecycle(_input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult> {
    throw AppError.unsupported('pipeline lifecycle mutation');
  }

  async create(input: CreatePipelineInput): Promise<PipelineSummary> {
    try {
      const args: CreatePipelineIpcArgs = {
        expectedWorkspacePath: input.cwd,
        taskSummary: input.taskSummary,
        stagesSnapshotJson: input.stagesSnapshotJson ?? null,
      };
      const pipelineId = await invoke<string>('create_pipeline', args);
      const startArgs: StartPipelineIpcArgs = { pipelineId };
      await invoke<void>('start_pipeline', startArgs);
      const appendArgs: AppendStageEntryIpcArgs = {
        pipelineId,
        stageId: 'intake',
        subagentRunId: null,
        providerId: null,
        model: null,
      };
      await invoke<number>('append_stage_entry', appendArgs);

      const summaries = await this.queryActive(input.cwd);
      const created = summaries.find((summary) => summary.pipelineId === pipelineId);
      if (!created) {
        throw new AppError('IPC_ERROR', `Created pipeline ${pipelineId} was not returned by the active ledger query`);
      }
      return created;
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
