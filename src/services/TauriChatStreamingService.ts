import { Channel, invoke } from '@tauri-apps/api/core';
import type { ChatStreamingService } from '../contracts/ChatStreamingService';
import type {
  ChatResponseActionInput,
  ChatStreamingListener,
  ChatStreamingResult,
  StartChatResponseInput,
} from '../domain/chatStreaming';
import type {
  ChatResponseActionIpcArgs,
  RetryChatResponseIpcArgs,
  StartChatResponseIpcArgs,
  StreamEventIpcDto,
} from '../adapters/tauri/ipc/chatStreaming';
import {
  mapChatStreamingResultIpc,
  mapStreamEventIpc,
} from '../adapters/tauri/mappers/chatStreamingMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const CHAT_STREAMING_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Chat streaming operation failed',
  IPC_ERROR: 'Chat streaming command failed',
  VALIDATION_ERROR: 'Chat streaming input is invalid',
  NOT_FOUND: 'Requested chat streaming scope was not found',
  CONFLICT: 'Chat streaming command conflicts with current conversation state',
  PERMISSION_DENIED: 'Chat streaming command was denied by the operating system',
  IO_ERROR: 'Chat streaming command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Chat streaming operation is unavailable',
  UNKNOWN_ERROR: 'Chat streaming command failed',
};

export class TauriChatStreamingService implements ChatStreamingService {
  async startResponse(
    input: StartChatResponseInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    requireText(input.triggerMessageId, 'trigger message ID');
    requireText(input.modelId, 'model ID');
    if (input.modeId !== undefined) requireText(input.modeId, 'mode ID');
    const channel = createStreamingChannel(onUpdate);
    const args: StartChatResponseIpcArgs = { input, onEvent: channel };
    try {
      const response: unknown = await invoke('chat_streaming_start', args);
      const result = mapChatStreamingResultIpc(response);
      // Guard against a backend serving a different scope than the request so a
      // mismatched workspace or conversation cannot reach the application.
      assertScopeMatches(result.workspacePath, result.conversationId, input);
      return result;
    } catch (cause) {
      throw normalizeChatStreamingError(cause);
    }
  }

  async stopResponse(input: ChatResponseActionInput): Promise<ChatStreamingResult> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    requireText(input.assistantMessageId, 'assistant message ID');
    const args: ChatResponseActionIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_streaming_stop', args);
      const result = mapChatStreamingResultIpc(response);
      assertScopeMatches(result.workspacePath, result.conversationId, input);
      return result;
    } catch (cause) {
      throw normalizeChatStreamingError(cause);
    }
  }

  async retryResponse(
    input: ChatResponseActionInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    requireText(input.assistantMessageId, 'assistant message ID');
    const channel = createStreamingChannel(onUpdate);
    const args: RetryChatResponseIpcArgs = { input, onEvent: channel };
    try {
      const response: unknown = await invoke('chat_streaming_retry', args);
      const result = mapChatStreamingResultIpc(response);
      assertScopeMatches(result.workspacePath, result.conversationId, input);
      return result;
    } catch (cause) {
      throw normalizeChatStreamingError(cause);
    }
  }
}

interface ChatStreamingScope {
  workspacePath: string;
  conversationId: string;
}

function createStreamingChannel(onUpdate: ChatStreamingListener): Channel<StreamEventIpcDto> {
  const channel = new Channel<StreamEventIpcDto>();
  // Decode every backend-pushed event through the mapper before it reaches the
  // listener so a malformed payload surfaces as a stable IPC error rather than
  // a raw transport value leaking into the application.
  channel.onmessage = (event: StreamEventIpcDto) => {
    onUpdate(mapStreamEventIpc(event));
  };
  return channel;
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Chat streaming workspace path is required');
  }
}

function requireText(value: string, field: string): void {
  if (!value.trim()) {
    throw new AppError('VALIDATION_ERROR', `Chat streaming ${field} is required`);
  }
}

function assertScopeMatches(
  workspacePath: string,
  conversationId: string,
  input: ChatStreamingScope,
): void {
  if (workspacePath !== input.workspacePath || conversationId !== input.conversationId) {
    throw new AppError('IPC_ERROR', CHAT_STREAMING_ERROR_MESSAGES.IPC_ERROR);
  }
}

function normalizeChatStreamingError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, CHAT_STREAMING_ERROR_MESSAGES[code]);
}
