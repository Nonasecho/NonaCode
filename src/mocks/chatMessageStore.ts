import { cloneChatMessage, type ChatMessage } from '../domain/chatTranscript';
import { chatToolCallsFollow, chatToolCallsMatchOwner } from '../domain/chatTools';
import { AppError } from '../shared/types';
import { chatMessageFixture } from './fixtures/chatTranscriptFixtures';

export interface ChatMessageSource {
  listMessages(): ChatMessage[];
  getMessage(workspacePath: string, conversationId: string, messageId: string): ChatMessage | null;
}

export interface ChatMessageStore extends ChatMessageSource {
  nextSequence(workspacePath: string, conversationId: string): number;
  append(message: ChatMessage): ChatMessage;
  replaceAssistantMessage(message: ChatMessage): ChatMessage;
  reset(): void;
}

export class MockChatMessageStore implements ChatMessageStore {
  private readonly seed: ChatMessage[];
  private messages: ChatMessage[];

  constructor(seed: readonly ChatMessage[] = chatMessageFixture) {
    this.seed = seed.map(cloneChatMessage);
    this.messages = this.seed.map(cloneChatMessage);
  }

  listMessages(): ChatMessage[] {
    return this.messages.map(cloneChatMessage);
  }

  getMessage(workspacePath: string, conversationId: string, messageId: string): ChatMessage | null {
    const message = this.messages.find((item) =>
      item.workspacePath === workspacePath &&
      item.conversationId === conversationId &&
      item.id === messageId
    );
    return message ? cloneChatMessage(message) : null;
  }

  nextSequence(workspacePath: string, conversationId: string): number {
    return this.messages
      .filter((message) => message.workspacePath === workspacePath && message.conversationId === conversationId)
      .reduce((highest, message) => Math.max(highest, message.sequence), 0) + 1;
  }

  append(message: ChatMessage): ChatMessage {
    if (this.messages.some((item) => item.id === message.id)) {
      throw new AppError('VALIDATION_ERROR', `Chat message ID already exists: ${message.id}`);
    }
    const expectedSequence = this.nextSequence(message.workspacePath, message.conversationId);
    if (message.sequence !== expectedSequence) {
      throw new AppError('VALIDATION_ERROR', `Chat message sequence must be ${expectedSequence}`);
    }
    validateAssistantAssociation(message, this.messages);
    const stored = cloneChatMessage(message);
    this.messages.push(stored);
    return cloneChatMessage(stored);
  }

  replaceAssistantMessage(message: ChatMessage): ChatMessage {
    const index = this.messages.findIndex((item) => item.id === message.id);
    if (index < 0) {
      throw new AppError('NOT_FOUND', `Chat message not found: ${message.id}`);
    }
    const existing = this.messages[index];
    if (
      existing.workspacePath !== message.workspacePath ||
      existing.conversationId !== message.conversationId ||
      existing.role !== 'assistant' ||
      message.role !== 'assistant' ||
      existing.sequence !== message.sequence ||
      existing.createdAt !== message.createdAt
    ) {
      throw new AppError('VALIDATION_ERROR', 'Assistant message identity cannot change');
    }
    if (!existing.assistant || !message.assistant) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response metadata is required for replacement');
    }
    if (existing.assistant.triggerMessageId !== message.assistant.triggerMessageId) {
      throw new AppError('VALIDATION_ERROR', 'Assistant trigger message cannot change');
    }
    if (message.assistant.attempt < existing.assistant.attempt) {
      throw new AppError('VALIDATION_ERROR', 'Assistant attempt cannot move backwards');
    }
    if (
      message.assistant.attempt === existing.assistant.attempt &&
      message.assistant.runId !== existing.assistant.runId
    ) {
      throw new AppError('VALIDATION_ERROR', 'Assistant run ID can change only on a new attempt');
    }
    if (message.assistant.attempt > existing.assistant.attempt + 1) {
      throw new AppError('VALIDATION_ERROR', 'Assistant attempt must advance one step at a time');
    }
    if (message.assistant.attempt === existing.assistant.attempt && !chatToolCallsFollow(
      existing.assistant.toolCalls,
      message.assistant.toolCalls,
    )) {
      throw new AppError('VALIDATION_ERROR', 'Assistant tool calls violate identity or transition ordering');
    }
    if (message.assistant.attempt === existing.assistant.attempt + 1 && (message.assistant.toolCalls?.length ?? 0) > 0) {
      throw new AppError('VALIDATION_ERROR', 'A new assistant attempt must reset tool calls');
    }
    validateAssistantAssociation(message, this.messages);
    const stored = cloneChatMessage(message);
    this.messages[index] = stored;
    return cloneChatMessage(stored);
  }

  reset(): void {
    this.messages = this.seed.map(cloneChatMessage);
  }
}

function validateAssistantAssociation(message: ChatMessage, messages: readonly ChatMessage[]): void {
  if (message.role === 'user') {
    if (message.assistant) {
      throw new AppError('VALIDATION_ERROR', 'User messages cannot contain assistant response metadata');
    }
    return;
  }
  if (!message.assistant) {
    return;
  }
  if (!chatToolCallsMatchOwner(
    message.assistant.toolCalls,
    message.id,
    message.assistant.runId,
    message.assistant.attempt,
  )) {
    throw new AppError('VALIDATION_ERROR', 'Assistant tool calls do not match their owning response');
  }
  const trigger = messages.find((item) =>
    item.id === message.assistant?.triggerMessageId &&
    item.workspacePath === message.workspacePath &&
    item.conversationId === message.conversationId
  );
  if (!trigger || trigger.role !== 'user' || trigger.sequence >= message.sequence) {
    throw new AppError('VALIDATION_ERROR', 'Assistant response must reference an earlier user message in the same scope');
  }
}
