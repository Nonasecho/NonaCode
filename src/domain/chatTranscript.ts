import { cloneChatAssistantResponse, type ChatAssistantResponseSnapshot } from './chatStreaming';

export type ChatMessageRole = 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  workspacePath: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  createdAt: string;
  sequence: number;
  assistant?: ChatAssistantResponseSnapshot;
}

export interface ChatTranscriptInput {
  workspacePath: string;
  conversationId: string;
  cursor?: string | null;
  limit?: number;
}

export interface ChatTranscriptPage {
  workspacePath: string;
  conversationId: string;
  items: ChatMessage[];
  olderCursor: string | null;
  total: number;
}

export function chatTranscriptInput(
  workspacePath: string,
  conversationId: string,
  cursor?: string | null,
  limit?: number,
): ChatTranscriptInput {
  return { workspacePath, conversationId, cursor, limit };
}

export function cloneChatMessage(message: ChatMessage): ChatMessage {
  return {
    ...message,
    assistant: cloneChatAssistantResponse(message.assistant),
  };
}
