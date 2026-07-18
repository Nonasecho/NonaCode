export type ConversationShareState = 'private' | 'shared';

export interface ConversationSummary {
  id: string;
  workspacePath: string;
  title: string;
  preview: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  unreadCount: number;
  shareState: ConversationShareState;
}

export interface ConversationListInput {
  workspacePath: string;
  cursor?: string | null;
  limit?: number;
}

export interface ConversationPage {
  workspacePath: string;
  items: ConversationSummary[];
  activeConversationId: string | null;
  nextCursor: string | null;
  total: number;
}

export interface ConversationScopedInput {
  workspacePath: string;
  conversationId: string;
}

export interface CreateConversationInput {
  workspacePath: string;
  title?: string;
}

export interface RenameConversationInput extends ConversationScopedInput {
  title: string;
}

export interface SetConversationPinnedInput extends ConversationScopedInput {
  pinned: boolean;
}

export interface SetConversationSharedInput extends ConversationScopedInput {
  shared: boolean;
}

export interface ConversationDeleteResult {
  removedConversationId: string;
  activeConversationId: string | null;
}

export function sortConversationSummaries(items: readonly ConversationSummary[]): ConversationSummary[] {
  return [...items].sort((left, right) => {
    if (left.pinned !== right.pinned) {
      return left.pinned ? -1 : 1;
    }
    return right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id);
  });
}

export function conversationListInput(
  workspacePath: string,
  cursor?: string | null,
  limit?: number,
): ConversationListInput {
  return { workspacePath, cursor, limit };
}

export function conversationScopedInput(
  workspacePath: string,
  conversationId: string,
): ConversationScopedInput {
  return { workspacePath, conversationId };
}

export function createConversationInput(workspacePath: string, title?: string): CreateConversationInput {
  return { workspacePath, title };
}

export function renameConversationInput(
  workspacePath: string,
  conversationId: string,
  title: string,
): RenameConversationInput {
  return { workspacePath, conversationId, title };
}

export function setConversationPinnedInput(
  workspacePath: string,
  conversationId: string,
  pinned: boolean,
): SetConversationPinnedInput {
  return { workspacePath, conversationId, pinned };
}

export function setConversationSharedInput(
  workspacePath: string,
  conversationId: string,
  shared: boolean,
): SetConversationSharedInput {
  return { workspacePath, conversationId, shared };
}
