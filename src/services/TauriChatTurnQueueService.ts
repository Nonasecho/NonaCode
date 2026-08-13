import { invoke } from '@tauri-apps/api/core';
import type { ChatTurnQueueService } from '../contracts/ChatTurnQueueService';
import type { ChatComposerScopeInput, SendChatMessageInput } from '../domain/chatComposer';
import type {
  ChatTurnQueueActionInput,
  ChatTurnQueueBlockInput,
  ChatTurnQueueClaimResult,
  ChatTurnQueueEnqueueResult,
  ChatTurnQueueSnapshot,
} from '../domain/chatTurnQueue';
import type {
  ChatTurnQueueActionIpcArgs,
  ChatTurnQueueBlockIpcArgs,
  ChatTurnQueueEnqueueIpcArgs,
  ChatTurnQueueScopeIpcArgs,
} from '../adapters/tauri/ipc/chatTurnQueue';
import {
  mapChatTurnQueueClaimResultIpc,
  mapChatTurnQueueEnqueueResultIpc,
  mapChatTurnQueueSnapshotIpc,
} from '../adapters/tauri/mappers/chatTurnQueueMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const CHAT_TURN_QUEUE_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Chat turn queue operation failed',
  IPC_ERROR: 'Chat turn queue command failed',
  VALIDATION_ERROR: 'Chat turn queue input is invalid',
  NOT_FOUND: 'Requested chat turn queue scope was not found',
  CONFLICT: 'Chat turn queue command conflicts with current queue state',
  PERMISSION_DENIED: 'Chat turn queue command was denied by the operating system',
  IO_ERROR: 'Chat turn queue command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Chat turn queue operation is unavailable',
  UNKNOWN_ERROR: 'Chat turn queue command failed',
};

export class TauriChatTurnQueueService implements ChatTurnQueueService {
  async list(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot> {
    requireScope(input.workspacePath);
    const args: ChatTurnQueueScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_list', args);
      return mapChatTurnQueueSnapshotIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }

  async enqueue(input: SendChatMessageInput): Promise<ChatTurnQueueEnqueueResult> {
    requireScope(input.workspacePath);
    const args: ChatTurnQueueEnqueueIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_enqueue', args);
      return mapChatTurnQueueEnqueueResultIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }

  async remove(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot> {
    requireScope(input.workspacePath);
    requireQueueItemId(input.queueItemId);
    const args: ChatTurnQueueActionIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_remove', args);
      return mapChatTurnQueueSnapshotIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }

  async pause(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot> {
    requireScope(input.workspacePath);
    const args: ChatTurnQueueScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_pause', args);
      return mapChatTurnQueueSnapshotIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }

  async resume(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot> {
    requireScope(input.workspacePath);
    const args: ChatTurnQueueScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_resume', args);
      return mapChatTurnQueueSnapshotIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }

  async claimNext(input: ChatComposerScopeInput): Promise<ChatTurnQueueClaimResult> {
    requireScope(input.workspacePath);
    const args: ChatTurnQueueScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_claim_next', args);
      return mapChatTurnQueueClaimResultIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }

  async complete(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot> {
    requireScope(input.workspacePath);
    requireQueueItemId(input.queueItemId);
    const args: ChatTurnQueueActionIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_complete', args);
      return mapChatTurnQueueSnapshotIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }

  async block(input: ChatTurnQueueBlockInput): Promise<ChatTurnQueueSnapshot> {
    requireScope(input.workspacePath);
    requireQueueItemId(input.queueItemId);
    requireBlockError(input.error);
    const args: ChatTurnQueueBlockIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_turn_queue_block', args);
      return mapChatTurnQueueSnapshotIpc(response, input);
    } catch (cause) {
      throw normalizeChatTurnQueueError(cause);
    }
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Chat turn queue workspace path is required');
  }
}

function requireQueueItemId(queueItemId: string): void {
  if (!queueItemId.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Chat turn queue item ID is required');
  }
}

function requireBlockError(error: string): void {
  if (!error.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Chat turn queue block error is required');
  }
}

function normalizeChatTurnQueueError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, CHAT_TURN_QUEUE_ERROR_MESSAGES[code]);
}
