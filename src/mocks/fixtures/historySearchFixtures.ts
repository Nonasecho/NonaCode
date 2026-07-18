import type {
  HistoryMessage,
  HistoryMessageSegment,
  HistorySearchPage,
  HistorySearchResult,
  HistorySearchSnippet,
} from '../../domain/historySearch';
import { chatMessageFixture } from './chatTranscriptFixtures';
import { initialConversationCatalogFixture } from './conversationFixtures';

export const historyMessageFixture: HistoryMessage[] = chatMessageFixture.map((item) => ({ ...item }));

export function conversationTitleFixture(conversationId: string): string {
  for (const workspace of initialConversationCatalogFixture) {
    const conversation = workspace.conversations.find((item) => item.id === conversationId);
    if (conversation) {
      return conversation.title;
    }
  }
  return conversationId;
}

export function createHistorySearchResultFixture(
  messageValue: HistoryMessage,
  snippet: HistorySearchSnippet,
): HistorySearchResult {
  return {
    messageId: messageValue.id,
    conversationId: messageValue.conversationId,
    conversationTitle: conversationTitleFixture(messageValue.conversationId),
    role: 'user',
    createdAt: messageValue.createdAt,
    snippet: { ...snippet },
    locator: {
      conversationId: messageValue.conversationId,
      messageId: messageValue.id,
      sequence: messageValue.sequence,
    },
  };
}

export function createHistorySearchPageFixture(
  workspacePath: string,
  query: string,
  conversationId: string | null,
  items: readonly HistorySearchResult[],
  nextCursor: string | null,
  total: number,
): HistorySearchPage {
  return {
    workspacePath,
    query,
    conversationId,
    items: items.map(cloneSearchResult),
    nextCursor,
    total,
  };
}

export function createHistoryMessageSegmentFixture(
  workspacePath: string,
  conversationId: string,
  targetMessageId: string,
  messages: readonly HistoryMessage[],
): HistoryMessageSegment {
  return {
    workspacePath,
    conversationId,
    conversationTitle: conversationTitleFixture(conversationId),
    targetMessageId,
    messages: messages.map((item) => ({ ...item })),
  };
}

function cloneSearchResult(result: HistorySearchResult): HistorySearchResult {
  return {
    ...result,
    snippet: { ...result.snippet },
    locator: { ...result.locator },
  };
}
