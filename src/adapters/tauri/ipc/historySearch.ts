/**
 * Wire DTOs for history search IPC boundary.
 * These types describe the runtime shape from Tauri commands.
 */

export interface HistorySearchSnippetDto {
  text: string;
  matchStart: number;
  matchEnd: number;
}

export interface HistoryMessageLocatorDto {
  conversationId: string;
  messageId: string;
  sequence: number;
}

export interface HistorySearchResultDto {
  messageId: string;
  conversationId: string;
  conversationTitle: string;
  role: string;
  createdAt: string;
  snippet: HistorySearchSnippetDto;
  locator: HistoryMessageLocatorDto;
}

export interface HistorySearchPageDto {
  workspacePath: string;
  query: string;
  conversationId: string | null;
  items: HistorySearchResultDto[];
  nextCursor: string | null;
  total: number;
}

export interface HistoryMessageDto {
  id: string;
  workspacePath: string;
  conversationId: string;
  role: string;
  content: string;
  createdAt: string;
  sequence: number;
}

export interface HistoryMessageSegmentDto {
  workspacePath: string;
  conversationId: string;
  conversationTitle: string;
  targetMessageId: string;
  messages: HistoryMessageDto[];
}
