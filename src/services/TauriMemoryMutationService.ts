import { invoke } from '@tauri-apps/api/core';
import type { MemoryMutationService } from '../contracts/MemoryMutationService';
import type {
  MemoryAcceptInput,
  MemoryAcceptResult,
  MemoryCreateInput,
  MemoryCreateResult,
  MemoryDeleteInput,
  MemoryDeleteResult,
  MemoryUpdateInput,
  MemoryUpdateResult,
} from '../domain/memory';
import { memoryMutationInputValidationError } from '../domain/memory';
import type {
  MemoryAcceptIpcArgs,
  MemoryCreateIpcArgs,
  MemoryDeleteIpcArgs,
  MemoryUpdateIpcArgs,
} from '../adapters/tauri/ipc/memory';
import {
  mapMemoryAcceptResultIpc,
  mapMemoryCreateResultIpc,
  mapMemoryDeleteResultIpc,
  mapMemoryUpdateResultIpc,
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

export class TauriMemoryMutationService implements MemoryMutationService {
  async create(input: MemoryCreateInput): Promise<MemoryCreateResult> {
    const error = memoryMutationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const args: MemoryCreateIpcArgs = {
      input: {
        action: input.action,
        workspacePath: input.workspacePath,
        expectedCatalogRevision: input.expectedCatalogRevision,
        draft: {
          slug: input.draft.slug,
          scope: input.draft.scope,
          type: input.draft.type,
          description: input.draft.description,
          body: input.draft.body,
          confidence: input.draft.confidence,
          sourceQuote: input.draft.sourceQuote,
          reasoning: input.draft.reasoning,
          aliases: [...input.draft.aliases],
          relations: input.draft.relations.map((relation) => ({
            kind: relation.kind,
            targetSlug: relation.targetSlug,
          })),
        },
      },
    };
    try {
      const response: unknown = await invoke('memory_create', args);
      return mapMemoryCreateResultIpc(response) as MemoryCreateResult;
    } catch (cause) {
      throw normalizeMemoryError(cause);
    }
  }

  async update(input: MemoryUpdateInput): Promise<MemoryUpdateResult> {
    const error = memoryMutationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const args: MemoryUpdateIpcArgs = {
      input: {
        action: input.action,
        workspacePath: input.workspacePath,
        memoryId: input.memoryId,
        expectedMemoryRevision: input.expectedMemoryRevision,
        draft: {
          description: input.draft.description,
          body: input.draft.body,
          confidence: input.draft.confidence,
          sourceQuote: input.draft.sourceQuote,
          reasoning: input.draft.reasoning,
          aliases: [...input.draft.aliases],
          relations: input.draft.relations.map((relation) => ({
            kind: relation.kind,
            targetSlug: relation.targetSlug,
          })),
        },
      },
    };
    try {
      const response: unknown = await invoke('memory_update', args);
      return mapMemoryUpdateResultIpc(response) as MemoryUpdateResult;
    } catch (cause) {
      throw normalizeMemoryError(cause);
    }
  }

  async delete(input: MemoryDeleteInput): Promise<MemoryDeleteResult> {
    const error = memoryMutationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const args: MemoryDeleteIpcArgs = {
      input: {
        action: input.action,
        workspacePath: input.workspacePath,
        memoryId: input.memoryId,
        expectedCatalogRevision: input.expectedCatalogRevision,
        expectedMemoryRevision: input.expectedMemoryRevision,
      },
    };
    try {
      const response: unknown = await invoke('memory_delete', args);
      return mapMemoryDeleteResultIpc(response) as MemoryDeleteResult;
    } catch (cause) {
      throw normalizeMemoryError(cause);
    }
  }

  async accept(input: MemoryAcceptInput): Promise<MemoryAcceptResult> {
    const error = memoryMutationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const args: MemoryAcceptIpcArgs = {
      input: {
        action: input.action,
        workspacePath: input.workspacePath,
        memoryId: input.memoryId,
        expectedMemoryRevision: input.expectedMemoryRevision,
      },
    };
    try {
      const response: unknown = await invoke('memory_accept', args);
      return mapMemoryAcceptResultIpc(response) as MemoryAcceptResult;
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
