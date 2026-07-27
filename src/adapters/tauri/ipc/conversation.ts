export interface ConversationSummaryIpcDto {
  id: string;
  workspacePath: string;
  title: string;
  preview: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  unreadCount: number;
  shareState: string;
}

export interface ConversationPageIpcDto {
  workspacePath: string;
  items: ConversationSummaryIpcDto[];
  activeConversationId: string | null;
  nextCursor: string | null;
  total: number;
}

export interface ConversationDeleteResultIpcDto {
  removedConversationId: string;
  activeConversationId: string | null;
}

export interface ConversationListIpcArgs extends Record<string, unknown> {
  workspacePath: string;
  cursor: string | null;
  limit: number | null;
}

export interface ConversationScopedIpcArgs extends Record<string, unknown> {
  workspacePath: string;
  conversationId: string;
}

export interface ConversationCreateIpcArgs extends Record<string, unknown> {
  workspacePath: string;
  title: string | null;
}

export interface ConversationRenameIpcArgs extends ConversationScopedIpcArgs {
  title: string;
}

export interface ConversationSetPinnedIpcArgs extends ConversationScopedIpcArgs {
  pinned: boolean;
}

export interface ConversationSetSharedIpcArgs extends ConversationScopedIpcArgs {
  shared: boolean;
}
