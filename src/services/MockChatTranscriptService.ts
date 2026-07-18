import type { ChatTranscriptService } from '../contracts/ChatTranscriptService';
import type { ChatTranscriptInput, ChatTranscriptPage } from '../domain/chatTranscript';
import {
  createChatTranscriptPageFixture,
} from '../mocks/fixtures/chatTranscriptFixtures';
import { MockChatMessageStore, type ChatMessageSource } from '../mocks/chatMessageStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const DEFAULT_PAGE_SIZE = 8;
const MAX_PAGE_SIZE = 50;

export class MockChatTranscriptService implements ChatTranscriptService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageSource: ChatMessageSource = new MockChatMessageStore(),
  ) {}

  async listMessages(input: ChatTranscriptInput): Promise<ChatTranscriptPage> {
    await this.prepare();
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const limit = input.limit ?? DEFAULT_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
      throw new AppError('VALIDATION_ERROR', `Chat transcript limit must be between 1 and ${MAX_PAGE_SIZE}`);
    }

    const scopedMessages = this.messageSource.listMessages()
      .filter((message) => message.workspacePath === workspacePath && message.conversationId === conversationId)
      .sort((left, right) => left.sequence - right.sequence || left.createdAt.localeCompare(right.createdAt));
    const end = parseCursor(input.cursor, scopedMessages.length);
    const start = Math.max(0, end - limit);

    return createChatTranscriptPageFixture(
      workspacePath,
      conversationId,
      scopedMessages.slice(start, end),
      start > 0 ? String(start) : null,
      scopedMessages.length,
    );
  }

  private async prepare(): Promise<void> {
    this.runtime.logEvent('chat.listMessages');
    this.runtime.maybeThrow('chat.listMessages');
    await this.runtime.delay(65);
  }
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new AppError('VALIDATION_ERROR', `${field} is required`);
  }
  return normalized;
}

function parseCursor(cursor: string | null | undefined, total: number): number {
  if (cursor === undefined || cursor === null) {
    return total;
  }
  if (!/^\d+$/.test(cursor)) {
    throw new AppError('VALIDATION_ERROR', 'Chat transcript cursor is invalid');
  }
  const end = Number(cursor);
  if (end > total) {
    throw new AppError('VALIDATION_ERROR', 'Chat transcript cursor is outside the current conversation');
  }
  return end;
}
