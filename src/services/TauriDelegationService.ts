import { invoke } from '@tauri-apps/api/core';
import type { DelegationService } from '../contracts/DelegationService';
import type { DelegationReceipt, DelegationRequestInput } from '../domain/agentSettings';
import { mapDelegationReceiptIpc } from '../adapters/tauri/mappers/agentSettingsMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const DELEGATION_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Delegation network operation failed',
  IPC_ERROR: 'Delegation command failed',
  VALIDATION_ERROR: 'Delegation input is invalid',
  NOT_FOUND: 'Requested delegation resource was not found',
  CONFLICT: 'Delegation command conflicts with current application state',
  PERMISSION_DENIED: 'Delegation command was denied by the operating system',
  IO_ERROR: 'Delegation command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Delegation operation is unavailable',
  UNKNOWN_ERROR: 'Delegation command failed',
};

export class TauriDelegationService implements DelegationService {
  async testDelegation(input: DelegationRequestInput): Promise<DelegationReceipt> {
    try {
      const response: unknown = await invoke('delegation_test', {
        input: {
          expectedRevision: input.expectedRevision,
          expectedModelCatalogRevision: input.expectedModelCatalogRevision,
          routeId: input.routeId,
          taskSummary: input.taskSummary,
        },
      });
      return mapDelegationReceiptIpc(response);
    } catch (error) {
      throw normalizeDelegationError(error);
    }
  }
}

function normalizeDelegationError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, DELEGATION_ERROR_MESSAGES[code]);
}
