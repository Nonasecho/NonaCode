import type { HistorySearchService } from '../contracts/HistorySearchService';
import type {
  HistoryMessageSegment,
  HistorySearchInput,
  HistorySearchPage,
  LoadHistorySegmentInput,
} from '../domain/historySearch';
import { createHistorySearchSnippet } from '../domain/historySearch';
import {
  createHistoryMessageSegmentFixture,
  createHistorySearchPageFixture,
  createHistorySearchResultFixture,
} from '../mocks/fixtures/historySearchFixtures';
import { MockChatMessageStore, type ChatMessageSource } from '../mocks/chatMessageStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const DEFAULT_SEARCH_PAGE_SIZE = 3;
const MAX_SEARCH_PAGE_SIZE = 50;
const DEFAULT_SEGMENT_RADIUS = 2;
const MAX_SEGMENT_RADIUS = 10;

export class MockHistorySearchService implements HistorySearchService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageSource: ChatMessageSource = new MockChatMessageStore(),
  ) {}

  async search(input: HistorySearchInput): Promise<HistorySearchPage> {
    await this.prepare('history.search', 70);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const query = requireText(input.query, 'search query');
    const normalizedQuery = query.toLocaleLowerCase();
    const conversationId = normalizeOptionalText(input.conversationId);
    const limit = input.limit ?? DEFAULT_SEARCH_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_PAGE_SIZE) {
      throw new AppError('VALIDATION_ERROR', `History search limit must be between 1 and ${MAX_SEARCH_PAGE_SIZE}`);
    }
    const offset = parseCursor(input.cursor);

    const matches = this.messageSource.listMessages()
      .filter((message) => message.workspacePath === workspacePath)
      .filter((message) => message.role === 'user')
      .filter((message) => conversationId === null || message.conversationId === conversationId)
      .filter((message) => message.content.toLocaleLowerCase().includes(normalizedQuery))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.sequence - left.sequence);

    if (offset > matches.length) {
      throw new AppError('VALIDATION_ERROR', 'History search cursor is outside the current result set');
    }
    const pageMessages = matches.slice(offset, offset + limit);
    const items = pageMessages.map((message) =>
      createHistorySearchResultFixture(message, createHistorySearchSnippet(message.content, normalizedQuery)),
    );
    const nextOffset = offset + items.length;
    return createHistorySearchPageFixture(
      workspacePath,
      query,
      conversationId,
      items,
      nextOffset < matches.length ? String(nextOffset) : null,
      matches.length,
    );
  }

  async loadSegment(input: LoadHistorySegmentInput): Promise<HistoryMessageSegment> {
    await this.prepare('history.loadSegment', 55);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.locator.conversationId, 'conversation ID');
    const messageId = requireText(input.locator.messageId, 'message ID');
    const radius = input.radius ?? DEFAULT_SEGMENT_RADIUS;
    if (!Number.isInteger(radius) || radius < 0 || radius > MAX_SEGMENT_RADIUS) {
      throw new AppError('VALIDATION_ERROR', `History segment radius must be between 0 and ${MAX_SEGMENT_RADIUS}`);
    }

    const conversationMessages = this.messageSource.listMessages()
      .filter((message) => message.workspacePath === workspacePath && message.conversationId === conversationId)
      .sort((left, right) => left.sequence - right.sequence);
    const targetIndex = conversationMessages.findIndex(
      (message) => message.id === messageId && message.sequence === input.locator.sequence,
    );
    if (targetIndex < 0) {
      throw new AppError('NOT_FOUND', `History message not found: ${messageId}`);
    }

    const start = Math.max(0, targetIndex - radius);
    const end = Math.min(conversationMessages.length, targetIndex + radius + 1);
    return createHistoryMessageSegmentFixture(
      workspacePath,
      conversationId,
      messageId,
      conversationMessages.slice(start, end),
    );
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new AppError('VALIDATION_ERROR', `${field} is required`);
  }
  return normalized;
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return requireText(value, 'conversation ID');
}

function parseCursor(cursor: string | null | undefined): number {
  if (cursor === undefined || cursor === null) {
    return 0;
  }
  if (!/^\d+$/.test(cursor)) {
    throw new AppError('VALIDATION_ERROR', 'History search cursor is invalid');
  }
  return Number(cursor);
}
