export type HistoryMessageRole = 'user' | 'assistant';

export interface HistoryMessage {
  id: string;
  workspacePath: string;
  conversationId: string;
  role: HistoryMessageRole;
  content: string;
  createdAt: string;
  sequence: number;
}

export interface HistorySearchSnippet {
  text: string;
  matchStart: number;
  matchEnd: number;
}

export interface HistoryMessageLocator {
  conversationId: string;
  messageId: string;
  sequence: number;
}

export interface HistorySearchResult {
  messageId: string;
  conversationId: string;
  conversationTitle: string;
  role: 'user';
  createdAt: string;
  snippet: HistorySearchSnippet;
  locator: HistoryMessageLocator;
}

export interface HistorySearchInput {
  workspacePath: string;
  query: string;
  conversationId?: string | null;
  cursor?: string | null;
  limit?: number;
}

export interface HistorySearchPage {
  workspacePath: string;
  query: string;
  conversationId: string | null;
  items: HistorySearchResult[];
  nextCursor: string | null;
  total: number;
}

export interface LoadHistorySegmentInput {
  workspacePath: string;
  locator: HistoryMessageLocator;
  radius?: number;
}

export interface HistoryMessageSegment {
  workspacePath: string;
  conversationId: string;
  conversationTitle: string;
  targetMessageId: string;
  messages: HistoryMessage[];
}

const SNIPPET_MAX_LENGTH = 112;

export function historySearchInput(
  workspacePath: string,
  query: string,
  conversationId?: string | null,
  cursor?: string | null,
  limit?: number,
): HistorySearchInput {
  return { workspacePath, query, conversationId, cursor, limit };
}

export function loadHistorySegmentInput(
  workspacePath: string,
  locator: HistoryMessageLocator,
  radius?: number,
): LoadHistorySegmentInput {
  return { workspacePath, locator, radius };
}

export function createHistorySearchSnippet(content: string, normalizedQuery: string): HistorySearchSnippet {
  const matchIndex = content.toLocaleLowerCase().indexOf(normalizedQuery);
  if (matchIndex < 0) {
    return { text: content.slice(0, SNIPPET_MAX_LENGTH), matchStart: 0, matchEnd: 0 };
  }

  const leadingRoom = Math.floor((SNIPPET_MAX_LENGTH - normalizedQuery.length) / 2);
  const start = Math.max(0, matchIndex - leadingRoom);
  const end = Math.min(content.length, start + SNIPPET_MAX_LENGTH);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < content.length ? '...' : '';
  const text = `${prefix}${content.slice(start, end)}${suffix}`;
  const relativeStart = prefix.length + matchIndex - start;
  return {
    text,
    matchStart: relativeStart,
    matchEnd: relativeStart + normalizedQuery.length,
  };
}

export function emptyHistorySearchPage(
  workspacePath: string,
  query: string,
  conversationId: string | null = null,
): HistorySearchPage {
  return {
    workspacePath,
    query,
    conversationId,
    items: [],
    nextCursor: null,
    total: 0,
  };
}
