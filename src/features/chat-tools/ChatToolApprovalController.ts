import type { ChatToolApprovalService } from '../../contracts/ChatToolApprovalService';
import { chatResponseActionInput, isActiveChatAssistantStatus } from '../../domain/chatStreaming';
import type { ChatStreamingListener, ChatStreamingResult } from '../../domain/chatStreaming';
import type {
  ChatToolDecisionInput,
  ChatToolDecisionResult,
  ChatToolFollowInput,
  ChatToolScopeInput,
  ChatToolScopeState,
} from '../../domain/chatTools';
import { AppError } from '../../shared/types';
import { cloneChatMessage, type ChatMessage } from '../../domain/chatTranscript';
import {
  validateChatStreamingAssistantMessage,
  validateChatStreamingResult,
  validateChatStreamingUpdate,
} from '../chat-streaming/ChatStreamingController';

export class ChatToolApprovalController {
  private activeWorkspacePath: string | null = null;
  private activeConversationId: string | null = null;
  private stateEpoch = 0;
  private actionEpoch = 0;
  private followEpoch = 0;

  constructor(private readonly service: ChatToolApprovalService) {}

  setActiveScope(workspacePath: string | null, conversationId: string | null): void {
    if (workspacePath === this.activeWorkspacePath && conversationId === this.activeConversationId) return;
    this.activeWorkspacePath = workspacePath;
    this.activeConversationId = conversationId;
    this.stateEpoch += 1;
    this.actionEpoch += 1;
    this.followEpoch += 1;
  }

  cancelPending(): void {
    this.stateEpoch += 1;
    this.actionEpoch += 1;
    this.followEpoch += 1;
  }

  async getScopeState(input: ChatToolScopeInput): Promise<ChatToolScopeState | null> {
    this.assertActiveScope(input);
    const epoch = ++this.stateEpoch;
    try {
      const result = await this.service.getScopeState(input);
      if (!this.isCurrent(this.stateEpoch, epoch, input)) return null;
      validateScopeState(result, input);
      return result;
    } catch (error) {
      if (!this.isCurrent(this.stateEpoch, epoch, input)) return null;
      throw error;
    }
  }

  async decideToolCall(input: ChatToolDecisionInput): Promise<ChatToolDecisionResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.actionEpoch;
    try {
      const result = await this.service.decideToolCall(input);
      if (!this.isCurrent(this.actionEpoch, epoch, input)) return null;
      validateDecisionResult(result, input);
      return result;
    } catch (error) {
      if (!this.isCurrent(this.actionEpoch, epoch, input)) return null;
      throw error;
    }
  }

  async followScope(
    input: ChatToolFollowInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.followEpoch;
    const action = chatResponseActionInput(input.workspacePath, input.conversationId, input.assistantMessageId);
    let previous: ChatMessage | null = null;
    try {
      const result = await this.service.followScope(input, (update) => {
        if (!this.isCurrent(this.followEpoch, epoch, input)) return;
        validateChatStreamingUpdate(update, action, input.assistantMessageId, previous);
        previous = cloneChatMessage(update.message);
        onUpdate(update);
      });
      if (!this.isCurrent(this.followEpoch, epoch, input)) return null;
      if (!result) return null;
      validateChatStreamingResult(result, action, input.assistantMessageId);
      return result;
    } catch (error) {
      if (!this.isCurrent(this.followEpoch, epoch, input)) return null;
      throw error;
    }
  }

  private assertActiveScope(input: ChatToolScopeInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath ||
      input.conversationId !== this.activeConversationId
    ) {
      throw new AppError('VALIDATION_ERROR', 'Chat tool request is outside the active scope');
    }
  }

  private isCurrent(
    currentEpoch: number,
    expectedEpoch: number,
    input: ChatToolScopeInput,
  ): boolean {
    return currentEpoch === expectedEpoch &&
      input.workspacePath === this.activeWorkspacePath &&
      input.conversationId === this.activeConversationId;
  }
}

function validateScopeState(result: ChatToolScopeState, input: ChatToolScopeInput): void {
  if (result.workspacePath !== input.workspacePath || result.conversationId !== input.conversationId) {
    throw new AppError('IPC_ERROR', 'Chat tool service returned an invalid scope state');
  }
  if (!result.message) return;
  validateChatStreamingAssistantMessage(
    result.message,
    chatResponseActionInput(input.workspacePath, input.conversationId, result.message.id),
    result.message.id,
  );
  if (!result.message.assistant || !isActiveChatAssistantStatus(result.message.assistant.status)) {
    throw new AppError('IPC_ERROR', 'Chat tool service returned a non-active response');
  }
}

function validateDecisionResult(result: ChatToolDecisionResult, input: ChatToolDecisionInput): void {
  if (result.workspacePath !== input.workspacePath || result.conversationId !== input.conversationId) {
    throw new AppError('IPC_ERROR', 'Chat tool service returned an invalid decision scope');
  }
  validateChatStreamingAssistantMessage(
    result.message,
    chatResponseActionInput(input.workspacePath, input.conversationId, input.assistantMessageId),
    input.assistantMessageId,
  );
  const call = result.message.assistant?.toolCalls?.find((candidate) => candidate.id === input.callId);
  const expectedStatus = input.decision === 'approve' ? 'approved' : 'rejected';
  if (
    !call ||
    call.runId !== input.runId ||
    call.attempt !== input.attempt ||
    call.status !== expectedStatus
  ) {
    throw new AppError('IPC_ERROR', 'Chat tool service returned an invalid decision result');
  }
}
