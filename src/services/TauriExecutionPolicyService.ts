import { invoke } from '@tauri-apps/api/core';
import type { ExecutionPolicyService } from '../contracts/ExecutionPolicyService';
import type {
  LoadExecutionPolicyInput,
  RestoreExecutionPolicyDefaultsInput,
  ExecutionPolicySnapshot,
  UpdateStageExecutionPolicyInput,
} from '../domain/executionPolicy';
import type {
  ExecutionPolicyLoadIpcArgs,
  ExecutionPolicyRestoreDefaultsIpcArgs,
  ExecutionPolicyUpdateStageIpcArgs,
} from '../adapters/tauri/ipc/executionPolicy';
import { mapExecutionPolicySnapshotIpc } from '../adapters/tauri/mappers/executionPolicyMapper';
import { AppError, type AppErrorCode } from '../shared/types';

/**
 * Stage 名称与输出路径来自用户自有配置，后端文本一律不透传：
 * 只保留校验过的错误码，消息使用代码自有常量。
 */
const EXECUTION_POLICY_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Execution policy network operation failed',
  IPC_ERROR: 'Execution policy command failed',
  VALIDATION_ERROR: 'Execution policy input is invalid',
  NOT_FOUND: 'Requested Execution policy resource was not found',
  CONFLICT: 'Execution policy command conflicts with current application state',
  PERMISSION_DENIED: 'Execution policy command was denied by the operating system',
  IO_ERROR: 'Execution policy command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Execution policy operation is unavailable',
  UNKNOWN_ERROR: 'Execution policy command failed',
};

export class TauriExecutionPolicyService implements ExecutionPolicyService {
  async loadPolicy(input: LoadExecutionPolicyInput): Promise<ExecutionPolicySnapshot> {
    const args: ExecutionPolicyLoadIpcArgs = {
      input: { workspacePath: input.workspacePath },
    };
    try {
      const response: unknown = await invoke('execution_policy_load', args);
      return mapExecutionPolicySnapshotIpc(response);
    } catch (error) {
      throw normalizeExecutionPolicyError(error);
    }
  }

  async updateStagePolicy(input: UpdateStageExecutionPolicyInput): Promise<ExecutionPolicySnapshot> {
    const args: ExecutionPolicyUpdateStageIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        expectedRevision: input.expectedRevision,
        expectedStageWorkflowRevision: input.expectedStageWorkflowRevision,
        stageId: input.stageId,
        mode: input.mode,
        applyPolicy: input.applyPolicy,
        allowedOutputPaths: [...input.allowedOutputPaths],
      },
    };
    try {
      const response: unknown = await invoke('execution_policy_update_stage', args);
      return mapExecutionPolicySnapshotIpc(response);
    } catch (error) {
      throw normalizeExecutionPolicyError(error);
    }
  }

  async restorePolicyDefaults(
    input: RestoreExecutionPolicyDefaultsInput,
  ): Promise<ExecutionPolicySnapshot> {
    const args: ExecutionPolicyRestoreDefaultsIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        expectedRevision: input.expectedRevision,
        expectedStageWorkflowRevision: input.expectedStageWorkflowRevision,
      },
    };
    try {
      const response: unknown = await invoke('execution_policy_restore_defaults', args);
      return mapExecutionPolicySnapshotIpc(response);
    } catch (error) {
      throw normalizeExecutionPolicyError(error);
    }
  }
}

function normalizeExecutionPolicyError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, EXECUTION_POLICY_ERROR_MESSAGES[code]);
}
