import type { ChatStreamingService } from '../../contracts/ChatStreamingService';
import {
  chatAssistantErrorMatchesStatus,
  chatStreamingUpdateMatchesStatus,
  isTerminalChatAssistantStatus,
  type ChatResponseActionInput,
  type ChatStreamingListener,
  type ChatStreamingResult,
  type ChatStreamingUpdate,
  type StartChatResponseInput,
} from '../../domain/chatStreaming';
import { cloneChatMessage, type ChatMessage } from '../../domain/chatTranscript';
import { chatToolCallsFollow, chatToolCallsMatchOwner } from '../../domain/chatTools';
import { AppError } from '../../shared/types';

type StreamingRequestInput = StartChatResponseInput | ChatResponseActionInput;

export class ChatStreamingController {
  private activeWorkspacePath: string | null = null;
  private activeConversationId: string | null = null;
  private responseEpoch = 0;

  constructor(private readonly service: ChatStreamingService) {}

  setActiveScope(workspacePath: string | null, conversationId: string | null): void {
    if (workspacePath === this.activeWorkspacePath && conversationId === this.activeConversationId) {
      return;
    }
    this.activeWorkspacePath = workspacePath;
    this.activeConversationId = conversationId;
    this.responseEpoch += 1;
  }

  cancelPending(): void {
    this.responseEpoch += 1;
  }

  startResponse(
    input: StartChatResponseInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult | null> {
    return this.runStreamingRequest(
      input,
      onUpdate,
      (listener) => this.service.startResponse(input, listener),
    );
  }

  retryResponse(
    input: ChatResponseActionInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult | null> {
    return this.runStreamingRequest(
      input,
      onUpdate,
      (listener) => this.service.retryResponse(input, listener),
    );
  }

  async stopResponse(input: ChatResponseActionInput): Promise<ChatStreamingResult | null> {
    this.assertActiveScope(input);
    const epoch = this.responseEpoch;
    try {
      const result = await this.service.stopResponse(input);
      if (!this.isCurrent(epoch, input)) {
        return null;
      }
      validateChatStreamingResult(result, input, input.assistantMessageId);
      // Any terminal status is accepted: the stream may have finished on its
      // own while the stop request was in flight.
      if (!result.message.assistant || !isTerminalChatAssistantStatus(result.message.assistant.status)) {
        throw new AppError('IPC_ERROR', 'Chat streaming stop returned a non-terminal response');
      }
      return result;
    } catch (error) {
      if (!this.isCurrent(epoch, input)) {
        return null;
      }
      throw error;
    }
  }

  private async runStreamingRequest(
    input: StreamingRequestInput,
    onUpdate: ChatStreamingListener,
    operation: (listener: ChatStreamingListener) => Promise<ChatStreamingResult>,
  ): Promise<ChatStreamingResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.responseEpoch;
    const streamState: { previous: ChatMessage | null } = { previous: null };
    const expectedMessageId = 'assistantMessageId' in input ? input.assistantMessageId : null;
    const listener: ChatStreamingListener = (update) => {
      if (!this.isCurrent(epoch, input)) {
        return;
      }
      validateChatStreamingUpdate(update, input, expectedMessageId, streamState.previous);
      streamState.previous = cloneChatMessage(update.message);
      onUpdate(update);
    };
    try {
      const result = await operation(listener);
      if (!this.isCurrent(epoch, input)) {
        return null;
      }
      validateChatStreamingResult(result, input, expectedMessageId);
      if (streamState.previous && streamState.previous.id !== result.message.id) {
        throw new AppError('IPC_ERROR', 'Chat streaming result does not match the update stream');
      }
      return result;
    } catch (error) {
      if (!this.isCurrent(epoch, input)) {
        return null;
      }
      throw error;
    }
  }

  private assertActiveScope(input: StreamingRequestInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath ||
      input.conversationId !== this.activeConversationId
    ) {
      throw new AppError('VALIDATION_ERROR', 'Chat streaming request is outside the active scope');
    }
  }

  private isCurrent(epoch: number, input: StreamingRequestInput): boolean {
    return epoch === this.responseEpoch &&
      input.workspacePath === this.activeWorkspacePath &&
      input.conversationId === this.activeConversationId;
  }
}

export function validateChatStreamingUpdate(
  update: ChatStreamingUpdate,
  input: StreamingRequestInput,
  expectedMessageId: string | null,
  previous: ChatMessage | null,
): void {
  validateChatStreamingAssistantMessage(update.message, input, expectedMessageId);
  const assistant = update.message.assistant!;
  if (!chatStreamingUpdateMatchesStatus(update.kind, assistant.status)) {
    throw new AppError('IPC_ERROR', 'Chat streaming update kind does not match assistant status');
  }
  if (previous) {
    const previousAssistant = previous.assistant;
    if (
      !previousAssistant ||
      previous.id !== update.message.id ||
      previous.sequence !== update.message.sequence ||
      previousAssistant.runId !== assistant.runId ||
      previousAssistant.attempt !== assistant.attempt ||
      !update.message.content.startsWith(previous.content) ||
      !assistant.thinking.startsWith(previousAssistant.thinking) ||
      !chatToolCallsFollow(previousAssistant.toolCalls, assistant.toolCalls)
    ) {
      throw new AppError('IPC_ERROR', 'Chat streaming update violates response identity or prefix ordering');
    }
    if (previousAssistant.usage && assistant.usage && (
      previousAssistant.usage.inputTokens > assistant.usage.inputTokens ||
      previousAssistant.usage.outputTokens > assistant.usage.outputTokens ||
      previousAssistant.usage.totalTokens > assistant.usage.totalTokens ||
      previousAssistant.usage.elapsedMs > assistant.usage.elapsedMs
    )) {
      throw new AppError('IPC_ERROR', 'Chat streaming usage moved backwards');
    }
  }
}

export function validateChatStreamingResult(
  result: ChatStreamingResult,
  input: StreamingRequestInput,
  expectedMessageId: string | null,
): void {
  if (result.workspacePath !== input.workspacePath || result.conversationId !== input.conversationId) {
    throw new AppError('IPC_ERROR', 'Chat streaming service returned an invalid result scope');
  }
  validateChatStreamingAssistantMessage(result.message, input, expectedMessageId);
  if (!isTerminalChatAssistantStatus(result.message.assistant!.status)) {
    throw new AppError('IPC_ERROR', 'Chat streaming service returned a non-terminal result');
  }
}

export function validateChatStreamingAssistantMessage(
  message: ChatMessage,
  input: StreamingRequestInput,
  expectedMessageId: string | null,
): void {
  const assistant = message.assistant;
  const expectedTrigger = 'triggerMessageId' in input ? input.triggerMessageId : null;
  const valid = message.workspacePath === input.workspacePath &&
    message.conversationId === input.conversationId &&
    message.role === 'assistant' &&
    message.sequence > 0 &&
    Boolean(assistant) &&
    assistant!.attempt > 0 &&
    Boolean(assistant!.runId.trim()) &&
    Boolean(assistant!.triggerMessageId.trim()) &&
    (!expectedMessageId || message.id === expectedMessageId) &&
    (!expectedTrigger || assistant!.triggerMessageId === expectedTrigger) &&
    usageIsValid(assistant!.usage) &&
    chatToolCallsMatchOwner(assistant!.toolCalls, message.id, assistant!.runId, assistant!.attempt) &&
    requestPayloadIsValid(assistant!.requestPayload) &&
    stopReasonIsValid(assistant!.stopReason) &&
    (isTerminalChatAssistantStatus(assistant!.status) ? assistant!.endedAt !== null : assistant!.endedAt === null) &&
    chatAssistantErrorMatchesStatus(assistant!.status, assistant!.error);
  if (!valid) {
    throw new AppError('IPC_ERROR', 'Chat streaming service returned an invalid assistant message');
  }
}

function usageIsValid(usage: ChatMessage['assistant'] extends infer _
  ? NonNullable<ChatMessage['assistant']>['usage']
  : never): boolean {
  return usage === null || (
    Number.isInteger(usage.inputTokens) && usage.inputTokens >= 0 &&
    Number.isInteger(usage.outputTokens) && usage.outputTokens >= 0 &&
    usage.totalTokens === usage.inputTokens + usage.outputTokens &&
    Number.isFinite(usage.elapsedMs) && usage.elapsedMs >= 0
  );
}

function requestPayloadIsValid(
  payload: ChatMessage['assistant'] extends infer _
    ? NonNullable<ChatMessage['assistant']>['requestPayload']
    : never,
): boolean {
  if (!payload) return true;
  return Boolean(payload.mode) &&
    Array.isArray(payload.tools) &&
    payload.tools.every((tool) => Boolean(tool.name)) &&
    Array.isArray(payload.messages) &&
    payload.messages.every((message) => Boolean(message.role));
}

/** Optional code-owned label (`max_tokens` / `stop` / ...); a present value
 * must be non-empty text. */
function stopReasonIsValid(reason: ChatMessage['assistant'] extends infer _
  ? NonNullable<ChatMessage['assistant']>['stopReason']
  : never): boolean {
  return reason === undefined || reason === null || reason.trim().length > 0;
}
