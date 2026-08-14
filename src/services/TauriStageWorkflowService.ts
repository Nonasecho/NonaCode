import { invoke } from '@tauri-apps/api/core';
import type { StageWorkflowService } from '../contracts/StageWorkflowService';
import type {
  LoadStageWorkflowInput,
  RestoreStageWorkflowDefaultsInput,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../domain/stageWorkflow';
import type {
  StageWorkflowLoadIpcArgs,
  StageWorkflowMutationIpcArgs,
  StageWorkflowRestoreDefaultsIpcArgs,
} from '../adapters/tauri/ipc/stageWorkflow';
import { mapStageWorkflowSnapshotIpc } from '../adapters/tauri/mappers/stageWorkflowMapper';
import { AppError, type AppErrorCode } from '../shared/types';

/**
 * Stage 名称与描述来自用户自有配置，后端文本一律不透传：
 * 只保留校验过的错误码，消息使用代码自有常量。
 */
const STAGE_WORKFLOW_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Stage workflow network operation failed',
  IPC_ERROR: 'Stage workflow command failed',
  VALIDATION_ERROR: 'Stage workflow input is invalid',
  NOT_FOUND: 'Requested Stage workflow resource was not found',
  CONFLICT: 'Stage workflow command conflicts with current application state',
  PERMISSION_DENIED: 'Stage workflow command was denied by the operating system',
  IO_ERROR: 'Stage workflow command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Stage workflow operation is unavailable',
  UNKNOWN_ERROR: 'Stage workflow command failed',
};

export class TauriStageWorkflowService implements StageWorkflowService {
  async loadWorkflow(input: LoadStageWorkflowInput): Promise<StageWorkflowSnapshot> {
    const args: StageWorkflowLoadIpcArgs = {
      input: { workspacePath: input.workspacePath },
    };
    try {
      const response: unknown = await invoke('stage_workflow_load', args);
      return mapStageWorkflowSnapshotIpc(response);
    } catch (error) {
      throw normalizeStageWorkflowError(error);
    }
  }

  async mutateWorkflow(input: StageWorkflowMutationInput): Promise<StageWorkflowSnapshot> {
    const args: StageWorkflowMutationIpcArgs = {
      input: projectStageWorkflowMutationInput(input),
    };
    try {
      const response: unknown = await invoke('stage_workflow_mutate', args);
      return mapStageWorkflowSnapshotIpc(response);
    } catch (error) {
      throw normalizeStageWorkflowError(error);
    }
  }

  async restoreDefaults(input: RestoreStageWorkflowDefaultsInput): Promise<StageWorkflowSnapshot> {
    const args: StageWorkflowRestoreDefaultsIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        expectedRevision: input.expectedRevision,
        expectedModelCatalogRevision: input.expectedModelCatalogRevision,
        expectedSkillCatalogRevision: input.expectedSkillCatalogRevision,
      },
    };
    try {
      const response: unknown = await invoke('stage_workflow_restore_defaults', args);
      return mapStageWorkflowSnapshotIpc(response);
    } catch (error) {
      throw normalizeStageWorkflowError(error);
    }
  }
}

function normalizeStageWorkflowError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, STAGE_WORKFLOW_ERROR_MESSAGES[code]);
}

/**
 * Rebuilds the flat wire record per variant so the payload is detached from
 * caller-owned input objects and matches the Rust internally-tagged enum
 * (kebab-case `action`, camelCase fields).
 */
function projectStageWorkflowMutationInput(input: StageWorkflowMutationInput): Record<string, unknown> {
  const base = {
    workspacePath: input.workspacePath,
    expectedRevision: input.expectedRevision,
    expectedModelCatalogRevision: input.expectedModelCatalogRevision,
    expectedSkillCatalogRevision: input.expectedSkillCatalogRevision,
  };
  switch (input.action) {
    case 'create-stage':
      return {
        action: input.action,
        ...base,
        stage: {
          id: input.stage.id,
          enabled: input.stage.enabled,
          required: input.stage.required,
          label: input.stage.label,
          description: input.stage.description,
          preferredModelId: input.stage.preferredModelId,
          skillIds: [...input.stage.skillIds],
        },
      };
    case 'update-stage':
      return {
        action: input.action,
        ...base,
        stageId: input.stageId,
        label: input.label,
        description: input.description,
        preferredModelId: input.preferredModelId,
        skillIds: [...input.skillIds],
      };
    case 'remove-stage':
      return { action: input.action, ...base, stageId: input.stageId };
    case 'toggle-stage':
      return { action: input.action, ...base, stageId: input.stageId, enabled: input.enabled };
    case 'set-stage-required':
      return { action: input.action, ...base, stageId: input.stageId, required: input.required };
    case 'reorder-stage':
      return { action: input.action, ...base, stageId: input.stageId, targetIndex: input.targetIndex };
    default:
      return assertNever(input);
  }
}

function assertNever(value: never): never {
  void value;
  throw new AppError('VALIDATION_ERROR', 'Unknown Stage workflow input');
}
