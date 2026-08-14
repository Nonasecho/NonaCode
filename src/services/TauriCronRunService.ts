import { invoke } from '@tauri-apps/api/core';
import type { CronRunService } from '../contracts/CronRunService';
import {
  mapCronRunHandoffResultIpc,
  mapCronRunMutationResultIpc,
  mapCronRunSnapshotIpc,
} from '../adapters/tauri/mappers/cronRunMapper';
import type {
  CronRunHandoffInput,
  CronRunHandoffResult,
  CronRunInput,
  CronRunMutationInput,
  CronRunMutationResult,
  CronRunRetryInput,
  CronRunSnapshot,
} from '../domain/cronRun';
import { AppError, type AppErrorCode } from '../shared/types';

// The run history projects task snapshots that carry authored scripts and
// headers, so the adapter preserves only a validated error code and replaces
// every message/context with code-owned constants (see ipc-convention.md
// authored-content rule).
const CRON_RUN_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Cron run network operation failed',
  IPC_ERROR: 'Cron run command failed',
  VALIDATION_ERROR: 'Cron run input is invalid',
  NOT_FOUND: 'Requested Cron run resource was not found',
  CONFLICT: 'Cron run command conflicts with current application state',
  PERMISSION_DENIED: 'Cron run command was denied by the operating system',
  IO_ERROR: 'Cron run command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Cron run operation is unavailable',
  UNKNOWN_ERROR: 'Cron run command failed',
};

export class TauriCronRunService implements CronRunService {
  async load(
    taskId: string | null = null,
    status: 'succeeded' | 'failed' | null = null,
  ): Promise<CronRunSnapshot> {
    try {
      const response: unknown = await invoke('cron_run_load', {
        taskId,
        status,
      });
      return mapCronRunSnapshotIpc(response);
    } catch (error) {
      throw normalizeCronRunError(error);
    }
  }

  async run(input: CronRunInput): Promise<CronRunMutationResult> {
    return this.mutate('cron_run_run', input);
  }

  async retry(input: CronRunRetryInput): Promise<CronRunMutationResult> {
    return this.mutate('cron_run_retry', input);
  }

  /**
   * Cron Prompt handoff (Task 7.2.2) runs through the real `cron_run_handoff`
   * command, which coordinates the conversation catalog, the chat composer,
   * and the persisted run history on the Rust side.
   */
  async handoff(input: CronRunHandoffInput): Promise<CronRunHandoffResult> {
    try {
      const response: unknown = await invoke('cron_run_handoff', {
        input: projectHandoffInput(input),
      });
      return mapCronRunHandoffResultIpc(response);
    } catch (error) {
      throw normalizeCronRunError(error);
    }
  }

  /**
   * History reset is a Mock/test fixture utility. The persisted backend does
   * not expose a destructive reset over IPC: the Rust store's idempotent
   * reset is locked in Rust tests, and this method advertises the capability
   * as unavailable without touching the transport.
   */
  reset(): void {
    throw AppError.unsupported('Cron run history reset');
  }

  private async mutate(
    command: string,
    input: CronRunMutationInput,
  ): Promise<CronRunMutationResult> {
    try {
      const response: unknown = await invoke(command, { input: projectMutationInput(input) });
      return mapCronRunMutationResultIpc(response);
    } catch (error) {
      throw normalizeCronRunError(error);
    }
  }
}

function normalizeCronRunError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, CRON_RUN_ERROR_MESSAGES[code]);
}

function projectMutationInput(input: CronRunMutationInput): Record<string, unknown> {
  switch (input.action) {
    case 'run':
      return {
        action: 'run',
        taskId: input.taskId,
        expectedCatalogRevision: input.expectedCatalogRevision,
        expectedTaskRevision: input.expectedTaskRevision,
        trigger: 'manual',
      };
    case 'retry':
      return {
        action: 'retry',
        taskId: input.taskId,
        expectedCatalogRevision: input.expectedCatalogRevision,
        expectedTaskRevision: input.expectedTaskRevision,
        originalRunId: input.originalRunId,
        trigger: 'retry',
      };
  }
}

function projectHandoffInput(input: CronRunHandoffInput): Record<string, unknown> {
  return {
    action: 'handoff',
    runId: input.runId,
    expectedHistoryRevision: input.expectedHistoryRevision,
    workspacePath: input.workspacePath,
    conversationId: input.conversationId,
  };
}
