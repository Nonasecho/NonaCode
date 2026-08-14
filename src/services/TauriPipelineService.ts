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
import {
  pipelineLifecycleMutationInputValidationError,
  pipelineLifecycleMutationResultValidationError,
  pipelineLifecycleSnapshotValidationError,
} from '../domain/pipeline';
import type {
  CreatePipelineIpcArgs,
  MutatePipelineLifecycleIpcArgs,
  PipelineDetailIpcDto,
  PipelineSummaryIpcDto,
  QueryActivePipelinesIpcArgs,
  QueryPipelineDetailIpcArgs,
  QueryPipelineLifecycleIpcArgs,
} from '../adapters/tauri/ipc/pipeline';
import {
  mapPipelineDetailIpc,
  mapPipelineLifecycleMutationResultIpc,
  mapPipelineLifecycleSnapshotIpc,
  mapPipelineSummaryIpc,
  mapPipelineSummaryListIpc,
} from '../adapters/tauri/mappers/pipelineMapper';
import { AppError } from '../shared/types';

export class TauriPipelineService implements PipelineService {
  readonly capabilities: PipelineCapabilities = {
    source: 'tauri-ledger',
    execution: 'unavailable',
    detail: 'ledger',
    lifecycleMutations: 'simulated',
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

  async queryLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot> {
    requireScope(input);
    const args: QueryPipelineLifecycleIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        pipelineId: input.pipelineId,
      },
    };
    try {
      const response: unknown = await invoke('query_pipeline_lifecycle', args);
      const lifecycle = mapPipelineLifecycleSnapshotIpc(response);
      const validationError = pipelineLifecycleSnapshotValidationError(lifecycle, input);
      if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
      return lifecycle;
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult> {
    requireScope(input);
    const inputError = pipelineLifecycleMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const args: MutatePipelineLifecycleIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        pipelineId: input.pipelineId,
        expectedRevision: input.expectedRevision,
        action: input.action,
        rejectionReason: input.rejectionReason,
      },
    };
    try {
      const response: unknown = await invoke('mutate_pipeline_lifecycle', args);
      const result = mapPipelineLifecycleMutationResultIpc(response);
      const validationError = pipelineLifecycleMutationResultValidationError(result, input);
      if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
      return result;
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async create(input: CreatePipelineInput): Promise<PipelineSummary> {
    try {
      const args: CreatePipelineIpcArgs = {
        expectedWorkspacePath: input.cwd,
        taskSummary: input.taskSummary,
        stagesSnapshotJson: input.stagesSnapshotJson ?? null,
      };
      const response: unknown = await invoke('create_pipeline_with_intake', args);
      return mapPipelineSummaryIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}

function requireScope(input: PipelineLifecycleScopeInput): void {
  if (!input.workspacePath.trim() || !input.pipelineId.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle workspace and Pipeline ID are required');
  }
}
