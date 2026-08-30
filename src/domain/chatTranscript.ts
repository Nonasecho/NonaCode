import { cloneChatAssistantResponse, type ChatAssistantResponseSnapshot } from './chatStreaming';

export type ChatMessageRole = 'user' | 'assistant';

/** A content-addressed image attached to a user message (item 5b). */
export interface ChatAttachment {
  /** `sha256:<hex64>` content address into the attachment store. */
  sha256: string;
  /** Display name from the attachment candidate. */
  name: string;
  /** Canonical media type of the object (`image/png` etc). */
  mediaType: string;
}

export interface ChatMessage {
  id: string;
  workspacePath: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  createdAt: string;
  sequence: number;
  assistant?: ChatAssistantResponseSnapshot;
  /** Image attachments carried by this user message (item 5b). */
  attachments?: ChatAttachment[];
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
