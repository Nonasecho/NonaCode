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

export const DEFAULT_CONVERSATION_TITLE = '新建会话';
export const DEFAULT_CONVERSATION_PREVIEW = '从这里开始新的工作记录';
export const CONVERSATION_TITLE_MAX_CHARS = 40;

export function createConversationInput(workspacePath: string, title?: string): CreateConversationInput {
  return { workspacePath, title };
}

/** Derive a sidebar title from the first user message. Empty content falls back to the default title. */
export function conversationTitleFromFirstMessage(content: string): string {
  const normalized = content.trim().replace(/\s+/g, ' ');
  if (!normalized) return DEFAULT_CONVERSATION_TITLE;
  const chars = Array.from(normalized);
  if (chars.length <= CONVERSATION_TITLE_MAX_CHARS) return normalized;
  return `${chars.slice(0, CONVERSATION_TITLE_MAX_CHARS).join('').trimEnd()}…`;
}

/** Full first-message text for sidebar hover marquee; falls back to the title. */
export function conversationMarqueeText(conversation: Pick<ConversationSummary, 'title' | 'preview'>): string {
  const preview = conversation.preview.trim();
  const source = preview && preview !== DEFAULT_CONVERSATION_PREVIEW
    ? preview
    : conversation.title;
  return source.replace(/\s+/g, ' ').trim();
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

export type ConversationGitBindingMode = 'local' | 'worktree';

export interface ConversationGitBinding {
  conversationId: string;
  workspacePath: string;
  gitAvailable: boolean;
  mode: ConversationGitBindingMode;
  activePath: string;
  worktreePath: string | null;
  branchName: string | null;
  baseBranch: string | null;
  dirtyCount: number;
  existsOnDisk: boolean;
  updatedAt: string | null;
}

export interface ProvisionConversationWorktreeInput extends ConversationScopedInput {
  branchName?: string | null;
}

export interface ReleaseConversationWorktreeInput extends ConversationScopedInput {
  force?: boolean;
}

export function provisionConversationWorktreeInput(
  workspacePath: string,
  conversationId: string,
  branchName?: string | null,
): ProvisionConversationWorktreeInput {
  return branchName ? { workspacePath, conversationId, branchName } : { workspacePath, conversationId };
}

export function releaseConversationWorktreeInput(
  workspacePath: string,
  conversationId: string,
  force = false,
): ReleaseConversationWorktreeInput {
  return { workspacePath, conversationId, force };
}

export function isIsolatedWorktreeBinding(
  binding: ConversationGitBinding | null | undefined,
): boolean {
  return Boolean(binding && binding.mode === 'worktree');
}

export function resolveConversationGitBranch(
  binding: ConversationGitBinding | null | undefined,
  fallbackBranch?: string | null,
): string | null {
  if (isIsolatedWorktreeBinding(binding)) {
    return binding?.branchName ?? fallbackBranch ?? null;
  }
  return fallbackBranch ?? binding?.branchName ?? null;
}

export function isWorktreeDirtyConflictError(error: unknown): boolean {
  if (!error) return false;
  const text = error instanceof Error ? error.message : String(error);
  return text.includes('WORKTREE_DIRTY') || text.includes('worktree_dirty');
}

export function resolveConversationBaseBranch(
  binding: ConversationGitBinding | null | undefined,
): string {
  const base = binding?.baseBranch?.trim();
  return base && base.length > 0 ? base : 'main';
}

export function isWorktreeMergeConflictError(error: unknown): boolean {
  if (!error) return false;
  const text = error instanceof Error ? error.message : String(error);
  return text.includes('MERGE_CONFLICT') || text.includes('merge_conflict');
}

export function isLocalCheckoutDirtyConflictError(error: unknown): boolean {
  if (!error) return false;
  const text = error instanceof Error ? error.message : String(error);
  return text.includes('LOCAL_CHECKOUT_DIRTY') || text.includes('workspace_dirty');
}



