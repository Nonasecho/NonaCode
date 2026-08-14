import { invoke } from '@tauri-apps/api/core';
import type { CronTaskService } from '../contracts/CronTaskService';
import type {
  CronTaskAction,
  CronTaskCreateInput,
  CronTaskDeleteInput,
  CronTaskDisableInput,
  CronTaskDraft,
  CronTaskEnableInput,
  CronTaskMutationInput,
  CronTaskMutationResult,
  CronTaskSnapshot,
  CronTaskUpdateInput,
} from '../domain/cronTask';
import {
  mapCronTaskMutationResultIpc,
  mapCronTaskSnapshotIpc,
} from '../adapters/tauri/mappers/cronTaskMapper';
import { AppError, type AppErrorCode } from '../shared/types';

// Cron task drafts carry authored HTTP headers and scripts, so the adapter
// preserves only a validated error code and replaces every message/context
// with code-owned constants (see ipc-convention.md authored-content rule).
const CRON_TASK_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Cron task network operation failed',
  IPC_ERROR: 'Cron task command failed',
  VALIDATION_ERROR: 'Cron task input is invalid',
  NOT_FOUND: 'Requested Cron task resource was not found',
  CONFLICT: 'Cron task command conflicts with current application state',
  PERMISSION_DENIED: 'Cron task command was denied by the operating system',
  IO_ERROR: 'Cron task command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Cron task operation is unavailable',
  UNKNOWN_ERROR: 'Cron task command failed',
};

export class TauriCronTaskService implements CronTaskService {
  async load(): Promise<CronTaskSnapshot> {
    try {
      const response: unknown = await invoke('cron_task_load');
      return mapCronTaskSnapshotIpc(response);
    } catch (error) {
      throw normalizeCronTaskError(error);
    }
  }

  async create(input: CronTaskCreateInput): Promise<CronTaskMutationResult> {
    return this.mutate('cron_task_create', input);
  }

  async update(input: CronTaskUpdateInput): Promise<CronTaskMutationResult> {
    return this.mutate('cron_task_update', input);
  }

  async delete(input: CronTaskDeleteInput): Promise<CronTaskMutationResult> {
    return this.mutate('cron_task_delete', input);
  }

  async enable(input: CronTaskEnableInput): Promise<CronTaskMutationResult> {
    return this.mutate('cron_task_enable', input);
  }

  async disable(input: CronTaskDisableInput): Promise<CronTaskMutationResult> {
    return this.mutate('cron_task_disable', input);
  }

  /**
   * Catalog reset is a Mock/test fixture utility. The persisted backend does
   * not expose a destructive reset over IPC: the Rust store's idempotent
   * reset is locked in Rust tests, and this method advertises the capability
   * as unavailable without touching the transport.
   */
  reset(): void {
    throw AppError.unsupported('Cron task catalog reset');
  }

  private async mutate(
    command: string,
    input: CronTaskMutationInput,
  ): Promise<CronTaskMutationResult> {
    try {
      const response: unknown = await invoke(command, { input: projectMutationInput(input) });
      return mapCronTaskMutationResultIpc(response);
    } catch (error) {
      throw normalizeCronTaskError(error);
    }
  }
}

function normalizeCronTaskError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, CRON_TASK_ERROR_MESSAGES[code]);
}

function projectMutationInput(input: CronTaskMutationInput): Record<string, unknown> {
  switch (input.action) {
    case 'create':
      return {
        action: 'create',
        expectedCatalogRevision: input.expectedCatalogRevision,
        enabled: input.enabled,
        draft: projectDraft(input.draft),
      };
    case 'update':
      return {
        action: 'update',
        taskId: input.taskId,
        expectedCatalogRevision: input.expectedCatalogRevision,
        expectedTaskRevision: input.expectedTaskRevision,
        draft: projectDraft(input.draft),
      };
    case 'delete':
    case 'enable':
    case 'disable':
      return {
        action: input.action,
        taskId: input.taskId,
        expectedCatalogRevision: input.expectedCatalogRevision,
        expectedTaskRevision: input.expectedTaskRevision,
      };
  }
}

function projectDraft(draft: CronTaskDraft): Record<string, unknown> {
  return {
    name: draft.name,
    description: draft.description,
    cronExpression: draft.cronExpression,
    remainingRuns: draft.remainingRuns,
    action: projectAction(draft.action),
  };
}

function projectAction(action: CronTaskAction): Record<string, unknown> {
  switch (action.kind) {
    case 'bash':
      return {
        kind: 'bash',
        script: action.script,
        workingDirectory: action.workingDirectory,
      };
    case 'http':
      return {
        kind: 'http',
        method: action.method,
        url: action.url,
        headers: action.headers.map((header) => ({ name: header.name, value: header.value })),
        body: action.body,
      };
    case 'prompt':
      return {
        kind: 'prompt',
        prompt: action.prompt,
        workingDirectory: action.workingDirectory,
      };
  }
}
