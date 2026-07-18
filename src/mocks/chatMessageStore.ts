import type { ChatMessage } from '../domain/chatTranscript';
import { AppError } from '../shared/types';
import { chatMessageFixture } from './fixtures/chatTranscriptFixtures';

export interface ChatMessageSource {
  listMessages(): ChatMessage[];
}

export interface ChatMessageStore extends ChatMessageSource {
  nextSequence(workspacePath: string, conversationId: string): number;
  append(message: ChatMessage): ChatMessage;
  reset(): void;
}

export class MockChatMessageStore implements ChatMessageStore {
  private readonly seed: ChatMessage[];
  private messages: ChatMessage[];

  constructor(seed: readonly ChatMessage[] = chatMessageFixture) {
    this.seed = seed.map(cloneMessage);
    this.messages = this.seed.map(cloneMessage);
  }

  listMessages(): ChatMessage[] {
    return this.messages.map(cloneMessage);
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
    const stored = cloneMessage(message);
    this.messages.push(stored);
    return cloneMessage(stored);
  }

  reset(): void {
    this.messages = this.seed.map(cloneMessage);
  }
}

function cloneMessage(message: ChatMessage): ChatMessage {
  return { ...message };
}
