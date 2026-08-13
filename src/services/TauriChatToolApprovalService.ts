import { Channel, invoke } from '@tauri-apps/api/core';
import type { ChatToolApprovalService } from '../contracts/ChatToolApprovalService';
import type { ChatStreamingListener, ChatStreamingResult } from '../domain/chatStreaming';
import type {
  ChatToolDecisionInput,
  ChatToolDecisionResult,
  ChatToolFollowInput,
  ChatToolScopeInput,
  ChatToolScopeState,
} from '../domain/chatTools';
import type {
  ChatToolDecisionIpcArgs,
  ChatToolFollowIpcArgs,
  ChatToolScopeIpcArgs,
  StreamEventIpcDto,
} from '../adapters/tauri/ipc/chatStreaming';
import {
  mapChatStreamingResultIpc,
  mapChatToolDecisionResultIpc,
  mapChatToolScopeStateIpc,
  mapStreamEventIpc,
} from '../adapters/tauri/mappers/chatStreamingMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const CHAT_TOOL_APPROVAL_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Chat tool approval operation failed',
  IPC_ERROR: 'Chat tool approval command failed',
  VALIDATION_ERROR: 'Chat tool approval input is invalid',
  NOT_FOUND: 'Requested chat tool approval scope was not found',
  CONFLICT: 'Chat tool approval command conflicts with current approval state',
  PERMISSION_DENIED: 'Chat tool approval command was denied by the operating system',
  IO_ERROR: 'Chat tool approval command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Chat tool approval operation is unavailable',
  UNKNOWN_ERROR: 'Chat tool approval command failed',
};

export class TauriChatToolApprovalService implements ChatToolApprovalService {
  async getScopeState(input: ChatToolScopeInput): Promise<ChatToolScopeState> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    const args: ChatToolScopeIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_tool_approval_get_scope_state', args);
      const state = mapChatToolScopeStateIpc(response);
      assertScopeMatches(state.workspacePath, state.conversationId, input);
      return state;
    } catch (cause) {
      throw normalizeChatToolApprovalError(cause);
    }
  }

  async followScope(
    input: ChatToolFollowInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult | null> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    requireText(input.assistantMessageId, 'assistant message ID');
    const channel = createStreamingChannel(onUpdate);
    const args: ChatToolFollowIpcArgs = { input, onEvent: channel };
    try {
      const response: unknown = await invoke('chat_tool_approval_follow', args);
      // The command returns null when the scope has no active run to follow.
      if (response === null) return null;
      const result = mapChatStreamingResultIpc(response);
      assertScopeMatches(result.workspacePath, result.conversationId, input);
      return result;
    } catch (cause) {
      throw normalizeChatToolApprovalError(cause);
    }
  }

  async decideToolCall(input: ChatToolDecisionInput): Promise<ChatToolDecisionResult> {
    requireScope(input.workspacePath);
    requireText(input.conversationId, 'conversation ID');
    requireText(input.assistantMessageId, 'assistant message ID');
    requireText(input.runId, 'assistant run ID');
    requireText(input.callId, 'tool call ID');
    if (!Number.isInteger(input.attempt) || input.attempt < 1) {
      throw new AppError('VALIDATION_ERROR', 'Chat tool approval attempt must be a positive integer');
    }
    if (input.decision !== 'approve' && input.decision !== 'reject') {
      throw new AppError('VALIDATION_ERROR', 'Chat tool approval decision is invalid');
    }
    const args: ChatToolDecisionIpcArgs = { input };
    try {
      const response: unknown = await invoke('chat_tool_approval_decide', args);
      const result = mapChatToolDecisionResultIpc(response);
      assertScopeMatches(result.workspacePath, result.conversationId, input);
      return result;
    } catch (cause) {
      throw normalizeChatToolApprovalError(cause);
    }
  }
}

interface ChatToolApprovalScope {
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
    throw new AppError('VALIDATION_ERROR', 'Chat tool approval workspace path is required');
  }
}

function requireText(value: string, field: string): void {
  if (!value.trim()) {
    throw new AppError('VALIDATION_ERROR', `Chat tool approval ${field} is required`);
  }
}

function assertScopeMatches(
  workspacePath: string,
  conversationId: string,
  input: ChatToolApprovalScope,
): void {
  if (workspacePath !== input.workspacePath || conversationId !== input.conversationId) {
    throw new AppError('IPC_ERROR', CHAT_TOOL_APPROVAL_ERROR_MESSAGES.IPC_ERROR);
  }
}

function normalizeChatToolApprovalError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, CHAT_TOOL_APPROVAL_ERROR_MESSAGES[code]);
}
