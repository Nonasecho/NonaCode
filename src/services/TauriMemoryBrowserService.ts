import { invoke } from '@tauri-apps/api/core';
import type { MemoryBrowserService } from '../contracts/MemoryBrowserService';
import type {
  MemoryBrowseInput,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryReadInput,
} from '../domain/memory';
import {
  memoryBrowseInputValidationError,
  memoryReadInputValidationError,
} from '../domain/memory';
import type {
  MemoryBrowseIpcArgs,
  MemoryReadIpcArgs,
} from '../adapters/tauri/ipc/memory';
import {
  mapMemoryBrowsePageIpc,
  mapMemoryDetailIpc,
} from '../adapters/tauri/mappers/memoryMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const MEMORY_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Memory network operation failed',
  IPC_ERROR: 'Memory command failed',
  VALIDATION_ERROR: 'Memory input is invalid',
  NOT_FOUND: 'Requested Memory resource was not found',
  CONFLICT: 'Memory command conflicts with current application state',
  PERMISSION_DENIED: 'Memory command was denied by the operating system',
  IO_ERROR: 'Memory command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Memory operation is unavailable',
  UNKNOWN_ERROR: 'Memory command failed',
};

export class TauriMemoryBrowserService implements MemoryBrowserService {
  async browse(input: MemoryBrowseInput): Promise<MemoryBrowsePage> {
    const error = memoryBrowseInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const args: MemoryBrowseIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        query: input.query,
        scopeFilter: input.scopeFilter,
        typeFilter: input.typeFilter,
        cursor: input.cursor,
        limit: input.limit,
      },
    };
    try {
      const response: unknown = await invoke('memory_browse', args);
      return mapMemoryBrowsePageIpc(response);
    } catch (cause) {
      throw normalizeMemoryError(cause);
    }
  }

  async read(input: MemoryReadInput): Promise<MemoryDetail> {
    const error = memoryReadInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const args: MemoryReadIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        memoryId: input.memoryId,
      },
    };
    try {
      const response: unknown = await invoke('memory_read', args);
      return mapMemoryDetailIpc(response);
    } catch (cause) {
      throw normalizeMemoryError(cause);
    }
  }
}

function normalizeMemoryError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, MEMORY_ERROR_MESSAGES[code]);
}
