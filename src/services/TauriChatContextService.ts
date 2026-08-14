import { Channel, invoke } from '@tauri-apps/api/core';
import type { ChatContextService } from '../contracts/ChatContextService';
import type { ChatComposerScopeInput } from '../domain/chatComposer';
import type {
  ChatContextCompactionInput,
  ChatContextCompactionListener,
  ChatContextCompactionResult,
  ChatContextScopeState,
} from '../domain/chatContext';
import type {
  ChatContextCompactionIpcArgs,
  ChatContextCompactionRequestIpcDto,
  ChatContextCompactionUpdateIpcDto,
  ChatContextScopeIpcArgs,
} from '../adapters/tauri/ipc/chatContext';
import {
  mapChatContextCompactionResultIpc,
  mapChatContextCompactionUpdateIpc,
  mapChatContextScopeStateIpc,
} from '../adapters/tauri/mappers/chatContextMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const CHAT_CONTEXT_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Chat context operation failed',
  IPC_ERROR: 'Chat context command failed',
  VALIDATION_ERROR: 'Chat context input is invalid',
  NOT_FOUND: 'Requested chat context scope was not found',
  CONFLICT: 'Chat context command conflicts with current scope state',
  PERMISSION_DENIED: 'Chat context command was denied by the operating system',
  IO_ERROR: 'Chat context command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Chat context operation is unavailable',
  UNKNOWN_ERROR: 'Chat context command failed',
};

export class TauriChatContextService implements ChatContextService {
  async getScopeState(input: ChatComposerScopeInput): Promise<ChatContextScopeState> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    const args: ChatContextScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_context_get_scope_state', args);
      const state = mapChatContextScopeStateIpc(response);
      assertScopeMatches(state.workspacePath, state.conversationId, input);
      return state;
    } catch (cause) {
      throw normalizeChatContextError(cause);
    }
  }

  async compact(
    input: ChatContextCompactionInput,
    onUpdate: ChatContextCompactionListener,
  ): Promise<ChatContextCompactionResult> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    if (input.trigger !== 'manual' && input.trigger !== 'automatic') {
      throw new AppError('VALIDATION_ERROR', 'Chat context compaction trigger is invalid');
    }
    const channel = createCompactionChannel(onUpdate);
    const request: ChatContextCompactionRequestIpcDto = {
      workspacePath: input.workspacePath,
      conversationId: input.conversationId,
      trigger: input.trigger,
    };
    const args: ChatContextCompactionIpcArgs = { input: request, onEvent: channel };
    try {
      const response: unknown = await invoke('chat_context_compact', args);
      const result = mapChatContextCompactionResultIpc(response);
      assertScopeMatches(result.workspacePath, result.conversationId, input);
      return result;
    } catch (cause) {
      throw normalizeChatContextError(cause);
    }
  }

  async followScope(input: ChatComposerScopeInput): Promise<ChatContextCompactionResult | null> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    const args: ChatContextScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_context_follow_scope', args);
      if (response === null) return null;
      const result = mapChatContextCompactionResultIpc(response);
      assertScopeMatches(result.workspacePath, result.conversationId, input);
      return result;
    } catch (cause) {
      throw normalizeChatContextError(cause);
    }
  }
}

interface ChatContextScope {
  workspacePath: string;
  conversationId: string;
}

function createCompactionChannel(
  onUpdate: ChatContextCompactionListener,
): Channel<ChatContextCompactionUpdateIpcDto> {
  const channel = new Channel<ChatContextCompactionUpdateIpcDto>();
  // Decode every backend-pushed update through the mapper before it reaches
  // the listener so a malformed payload surfaces as a stable IPC error rather
  // than a raw transport value leaking into the application.
  channel.onmessage = (event: ChatContextCompactionUpdateIpcDto) => {
    onUpdate(mapChatContextCompactionUpdateIpc(event));
  };
  return channel;
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Chat context workspace path is required');
  }
}

function requireText(value: string, field: string): void {
  if (!value.trim()) {
    throw new AppError('VALIDATION_ERROR', `Chat context ${field} is required`);
  }
}

function assertScopeMatches(
  workspacePath: string,
  conversationId: string,
  input: ChatContextScope,
): void {
  if (workspacePath !== input.workspacePath || conversationId !== input.conversationId) {
    throw new AppError('IPC_ERROR', CHAT_CONTEXT_ERROR_MESSAGES.IPC_ERROR);
  }
}

function normalizeChatContextError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, CHAT_CONTEXT_ERROR_MESSAGES[code]);
}
