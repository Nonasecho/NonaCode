import { invoke } from '@tauri-apps/api/core';
import type { MemoryOrganizerService } from '../contracts/MemoryOrganizerService';
import type {
  MemoryOrganizerApplyInput,
  MemoryOrganizerApplyResult,
  MemoryOrganizerClearMemoryInput,
  MemoryOrganizerClearMemoryResult,
  MemoryOrganizerHistoryClearInput,
  MemoryOrganizerHistoryClearResult,
  MemoryOrganizerHistoryInput,
  MemoryOrganizerHistorySnapshot,
  MemoryOrganizerModelRef,
  MemoryOrganizerRunDetail,
  MemoryOrganizerRunInput,
  MemoryOrganizerRunReadInput,
  MemoryOrganizerSettings,
  MemoryOrganizerSettingsUpdateInput,
  MemoryQuotaReadInput,
  MemoryQuotaSummary,
} from '../domain/memoryOrganizer';
import {
  cloneMemoryOrganizerSettingsUpdateInput,
  memoryOrganizerHistoryInputValidationError,
  memoryOrganizerRunInputValidationError,
  memoryOrganizerRunReadInputValidationError,
  memoryOrganizerSettingsUpdateInputValidationError,
} from '../domain/memoryOrganizer';
import type {
  MemoryOrganizerHistoryIpcArgs,
  MemoryOrganizerRunReadIpcArgs,
  MemoryOrganizerSettingsUpdateIpcArgs,
  MemoryQuotaReadIpcArgs,
} from '../adapters/tauri/ipc/memoryOrganizer';
import {
  mapMemoryOrganizerHistorySnapshotIpc,
  mapMemoryOrganizerModelCatalogIpc,
  mapMemoryOrganizerRunDetailIpc,
  mapMemoryOrganizerSettingsIpc,
  mapMemoryQuotaSummaryIpc,
} from '../adapters/tauri/mappers/memoryOrganizerMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Memory Organizer network operation failed',
  IPC_ERROR: 'Memory Organizer command failed',
  VALIDATION_ERROR: 'Memory Organizer input is invalid',
  NOT_FOUND: 'Requested Memory Organizer resource was not found',
  CONFLICT: 'Memory Organizer command conflicts with current application state',
  PERMISSION_DENIED: 'Memory Organizer command was denied by the operating system',
  IO_ERROR: 'Memory Organizer command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Memory Organizer operation is unavailable',
  UNKNOWN_ERROR: 'Memory Organizer command failed',
};

// Task 3.2.1 implements the read-side of MemoryOrganizerService. The execution
// methods (runNow/apply/clearHistory/clearMemory) remain unavailable until Task 3.2.2.
export class TauriMemoryOrganizerService implements MemoryOrganizerService {
  async listModels(): Promise<MemoryOrganizerModelRef[]> {
    try {
      const response: unknown = await invoke('memory_organizer_list_models');
      return mapMemoryOrganizerModelCatalogIpc(response);
    } catch (cause) {
      throw normalizeOrganizerError(cause);
    }
  }

  async readSettings(): Promise<MemoryOrganizerSettings> {
    try {
      const response: unknown = await invoke('memory_organizer_read_settings');
      return mapMemoryOrganizerSettingsIpc(response);
    } catch (cause) {
      throw normalizeOrganizerError(cause);
    }
  }

  async updateSettings(input: MemoryOrganizerSettingsUpdateInput): Promise<MemoryOrganizerSettings> {
    const error = memoryOrganizerSettingsUpdateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneMemoryOrganizerSettingsUpdateInput(input);
    const args: MemoryOrganizerSettingsUpdateIpcArgs = {
      input: {
        expectedRevision: detached.expectedRevision,
        draft: projectSettingsDraft(detached.draft),
      },
    };
    try {
      const response: unknown = await invoke('memory_organizer_update_settings', args);
      return mapMemoryOrganizerSettingsIpc(response);
    } catch (cause) {
      throw normalizeOrganizerError(cause);
    }
  }

  async readQuota(input: MemoryQuotaReadInput): Promise<MemoryQuotaSummary> {
    const detached = { ...input };
    if (
      detached.workspacePath !== null &&
      (typeof detached.workspacePath !== 'string' || detached.workspacePath.trim() === '')
    ) {
      throw new AppError('VALIDATION_ERROR', 'Memory quota workspace is invalid');
    }
    const args: MemoryQuotaReadIpcArgs = {
      input: { workspacePath: detached.workspacePath },
    };
    try {
      const response: unknown = await invoke('memory_organizer_read_quota', args);
      return mapMemoryQuotaSummaryIpc(response);
    } catch (cause) {
      throw normalizeOrganizerError(cause);
    }
  }

  async listHistory(input: MemoryOrganizerHistoryInput): Promise<MemoryOrganizerHistorySnapshot> {
    const error = memoryOrganizerHistoryInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = { ...input };
    const args: MemoryOrganizerHistoryIpcArgs = { input: { statusFilter: detached.statusFilter } };
    try {
      const response: unknown = await invoke('memory_organizer_list_history', args);
      return mapMemoryOrganizerHistorySnapshotIpc(response);
    } catch (cause) {
      throw normalizeOrganizerError(cause);
    }
  }

  async readRun(input: MemoryOrganizerRunReadInput): Promise<MemoryOrganizerRunDetail> {
    const error = memoryOrganizerRunReadInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = { ...input };
    const args: MemoryOrganizerRunReadIpcArgs = { input: { runId: detached.runId } };
    try {
      const response: unknown = await invoke('memory_organizer_read_run', args);
      return mapMemoryOrganizerRunDetailIpc(response);
    } catch (cause) {
      throw normalizeOrganizerError(cause);
    }
  }

  // ---- Execution methods: Task 3.2.2 (intentionally unavailable) ----

  async runNow(_input: MemoryOrganizerRunInput): Promise<MemoryOrganizerRunDetail> {
    // Validate input shape for early, transport-coherent rejection before declaring unsupported.
    const inputError = memoryOrganizerRunInputValidationError(_input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    throw AppError.unsupported('MemoryOrganizerService.runNow');
  }

  async apply(_input: MemoryOrganizerApplyInput): Promise<MemoryOrganizerApplyResult> {
    throw AppError.unsupported('MemoryOrganizerService.apply');
  }

  async clearHistory(
    _input: MemoryOrganizerHistoryClearInput,
  ): Promise<MemoryOrganizerHistoryClearResult> {
    throw AppError.unsupported('MemoryOrganizerService.clearHistory');
  }

  async clearMemory(
    _input: MemoryOrganizerClearMemoryInput,
  ): Promise<MemoryOrganizerClearMemoryResult> {
    throw AppError.unsupported('MemoryOrganizerService.clearMemory');
  }
}

function projectSettingsDraft(draft: MemoryOrganizerSettingsUpdateInput['draft']) {
  return {
    enabled: draft.enabled,
    model: draft.model ? { id: draft.model.id, providerId: draft.model.providerId, label: draft.model.label } : null,
    frequency: draft.frequency,
    localTime: draft.localTime,
    weekday: draft.weekday,
    targetScope: draft.targetScope,
    mode: draft.mode,
  };
}

function normalizeOrganizerError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, ERROR_MESSAGES[code]);
}
