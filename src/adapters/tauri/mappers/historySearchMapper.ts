import { AppError } from '../../../shared/types';
import {
  HistoryMessage,
  HistoryMessageLocator,
  HistoryMessageSegment,
  HistorySearchPage,
  HistorySearchResult,
  HistorySearchSnippet,
} from '../../../domain/historySearch';
import {
  HistoryMessageDto,
  HistoryMessageLocatorDto,
  HistoryMessageSegmentDto,
  HistorySearchPageDto,
  HistorySearchResultDto,
  HistorySearchSnippetDto,
} from '../ipc/historySearch';

function expectRecord(value: unknown, path: string = 'payload'): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('IPC_ERROR', `Expected object at ${path}, got ${typeof value}`);
  }
  return value as Record<string, unknown>;
}

export function mapHistorySearchPage(payload: unknown): HistorySearchPage {
  const dto = expectRecord(payload);

  const workspacePath = expectString(dto.workspacePath, 'workspacePath');
  const query = expectString(dto.query, 'query');
  const conversationId = expectOptionalString(dto.conversationId, 'conversationId');
  const items = expectArray(dto.items, 'items');
  const nextCursor = expectOptionalString(dto.nextCursor, 'nextCursor');
  const total = expectNumber(dto.total, 'total');

  return {
    workspacePath,
    query,
    conversationId,
    items: items.map((item, index) => mapHistorySearchResult(item, `items[${index}]`)),
    nextCursor,
    total,
  };
}

function mapHistorySearchResult(payload: unknown, path: string): HistorySearchResult {
  const dto = expectRecord(payload, path);

  const messageId = expectString(dto.messageId, `${path}.messageId`);
  const conversationId = expectString(dto.conversationId, `${path}.conversationId`);
  const conversationTitle = expectString(dto.conversationTitle, `${path}.conversationTitle`);
  const role = expectHistoryRole(dto.role, `${path}.role`);
  const createdAt = expectString(dto.createdAt, `${path}.createdAt`);
  const snippet = mapHistorySearchSnippet(dto.snippet, `${path}.snippet`);
  const locator = mapHistoryMessageLocator(dto.locator, `${path}.locator`);

  if (role !== 'user') {
    throw new AppError('IPC_ERROR', `Expected role 'user' at ${path}.role, got '${role}'`);
  }

  return {
    messageId,
    conversationId,
    conversationTitle,
    role,
    createdAt,
    snippet,
    locator,
  };
}

function mapHistorySearchSnippet(payload: unknown, path: string): HistorySearchSnippet {
  const dto = expectRecord(payload, path);

  const text = expectString(dto.text, `${path}.text`);
  const matchStart = expectNumber(dto.matchStart, `${path}.matchStart`);
  const matchEnd = expectNumber(dto.matchEnd, `${path}.matchEnd`);

  return { text, matchStart, matchEnd };
}

function mapHistoryMessageLocator(payload: unknown, path: string): HistoryMessageLocator {
  const dto = expectRecord(payload, path);

  const conversationId = expectString(dto.conversationId, `${path}.conversationId`);
  const messageId = expectString(dto.messageId, `${path}.messageId`);
  const sequence = expectNumber(dto.sequence, `${path}.sequence`);

  return { conversationId, messageId, sequence };
}

export function mapHistoryMessageSegment(payload: unknown): HistoryMessageSegment {
  const dto = expectRecord(payload);

  const workspacePath = expectString(dto.workspacePath, 'workspacePath');
  const conversationId = expectString(dto.conversationId, 'conversationId');
  const conversationTitle = expectString(dto.conversationTitle, 'conversationTitle');
  const targetMessageId = expectString(dto.targetMessageId, 'targetMessageId');
  const messages = expectArray(dto.messages, 'messages');

  return {
    workspacePath,
    conversationId,
    conversationTitle,
    targetMessageId,
    messages: messages.map((msg, index) => mapHistoryMessage(msg, `messages[${index}]`)),
  };
}

function mapHistoryMessage(payload: unknown, path: string): HistoryMessage {
  const dto = expectRecord(payload, path);

  const id = expectString(dto.id, `${path}.id`);
  const workspacePath = expectString(dto.workspacePath, `${path}.workspacePath`);
  const conversationId = expectString(dto.conversationId, `${path}.conversationId`);
  const role = expectHistoryRole(dto.role, `${path}.role`);
  const content = expectString(dto.content, `${path}.content`);
  const createdAt = expectString(dto.createdAt, `${path}.createdAt`);
  const sequence = expectNumber(dto.sequence, `${path}.sequence`);

  return {
    id,
    workspacePath,
    conversationId,
    role,
    content,
    createdAt,
    sequence,
  };
}

function expectHistoryRole(value: unknown, path: string): 'user' | 'assistant' {
  if (value !== 'user' && value !== 'assistant') {
    throw new AppError('IPC_ERROR', `Invalid role at ${path}: expected 'user' or 'assistant', got ${JSON.stringify(value)}`);
  }
  return value;
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    throw new AppError('IPC_ERROR', `Expected string at ${path}, got ${typeof value}`);
  }
  return value;
}

function expectOptionalString(value: unknown, path: string): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new AppError('IPC_ERROR', `Expected string or null at ${path}, got ${typeof value}`);
  }
  return value;
}

function expectNumber(value: unknown, path: string): number {
  if (typeof value !== 'number') {
    throw new AppError('IPC_ERROR', `Expected number at ${path}, got ${typeof value}`);
  }
  return value;
}

function expectArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new AppError('IPC_ERROR', `Expected array at ${path}, got ${typeof value}`);
  }
  return value;
}
