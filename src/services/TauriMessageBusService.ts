import { invoke } from '@tauri-apps/api/core';
import type { MessageBusService } from '../contracts/MessageBusService';
import type {
  LoadMessageBusInput,
  MessageBusSnapshot,
  SendMessageInput,
} from '../domain/messageBus';
import type {
  MessageBusLoadIpcArgs,
  MessageBusSendIpcArgs,
} from '../adapters/tauri/ipc/messageBus';
import { mapMessageBusSnapshotIpc } from '../adapters/tauri/mappers/messageBusMapper';
import { AppError, type AppErrorCode } from '../shared/types';

/**
 * Message bodies and Agent identities are user-authored content, and the
 * backend text (including the workspace path) must never re-enter the
 * application: only the validated error code is preserved, messages use
 * code-owned constants, and context is dropped.
 */
const MESSAGE_BUS_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Message Bus operation failed',
  IPC_ERROR: 'Message Bus command failed',
  VALIDATION_ERROR: 'Message Bus input is invalid',
  NOT_FOUND: 'Requested Message Bus resource was not found',
  CONFLICT: 'Message Bus command conflicts with current application state',
  PERMISSION_DENIED: 'Message Bus command was denied by the operating system',
  IO_ERROR: 'Message Bus command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Message Bus operation is unavailable',
  UNKNOWN_ERROR: 'Message Bus command failed',
};

export class TauriMessageBusService implements MessageBusService {
  async loadMessages(input: LoadMessageBusInput): Promise<MessageBusSnapshot> {
    requireScope(input.workspacePath);
    const args: MessageBusLoadIpcArgs = {
      input: { workspacePath: input.workspacePath },
    };
    try {
      const response: unknown = await invoke('execution_coordination_message_load', args);
      const snapshot = mapMessageBusSnapshotIpc(response);
      if (snapshot.workspacePath !== input.workspacePath) {
        throw new AppError('IPC_ERROR', MESSAGE_BUS_ERROR_MESSAGES.IPC_ERROR);
      }
      return snapshot;
    } catch (error) {
      throw normalizeMessageBusError(error);
    }
  }

  async sendMessage(input: SendMessageInput): Promise<MessageBusSnapshot> {
    requireScope(input.workspacePath);
    const args: MessageBusSendIpcArgs = {
      input: {
        workspacePath: input.workspacePath,
        expectedRevision: input.expectedRevision,
        expectedAgentCatalogRevision: input.expectedAgentCatalogRevision,
        sourceAgentId: input.sourceAgentId,
        targetAgentId: input.targetAgentId,
        body: input.body,
      },
    };
    try {
      const response: unknown = await invoke('execution_coordination_message_send', args);
      const snapshot = mapMessageBusSnapshotIpc(response);
      if (snapshot.workspacePath !== input.workspacePath) {
        throw new AppError('IPC_ERROR', MESSAGE_BUS_ERROR_MESSAGES.IPC_ERROR);
      }
      return snapshot;
    } catch (error) {
      throw normalizeMessageBusError(error);
    }
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Message Bus workspace path is required');
  }
}

function normalizeMessageBusError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, MESSAGE_BUS_ERROR_MESSAGES[code]);
}
