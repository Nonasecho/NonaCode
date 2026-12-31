import type {
  ConversationDeleteResult,
  ConversationGitBinding,
  ConversationListInput,
  ConversationPage,
  ConversationScopedInput,
  ConversationSummary,
  CreateConversationInput,
  ProvisionConversationWorktreeInput,
  ReleaseConversationWorktreeInput,
  RenameConversationInput,
  SetConversationPinnedInput,
  SetConversationSharedInput,
} from '../domain/conversation';

export interface ConversationCatalogService {
  list(input: ConversationListInput): Promise<ConversationPage>;
  select(input: ConversationScopedInput): Promise<ConversationSummary>;
  create(input: CreateConversationInput): Promise<ConversationSummary>;
  rename(input: RenameConversationInput): Promise<ConversationSummary>;
  delete(input: ConversationScopedInput): Promise<ConversationDeleteResult>;
  setPinned(input: SetConversationPinnedInput): Promise<ConversationSummary>;
  setShared(input: SetConversationSharedInput): Promise<ConversationSummary>;
  getGitBinding?(input: ConversationScopedInput): Promise<ConversationGitBinding>;
  provisionWorktree?(input: ProvisionConversationWorktreeInput): Promise<ConversationGitBinding>;
  releaseWorktree?(input: ReleaseConversationWorktreeInput): Promise<ConversationGitBinding>;
  mergeWorktree?(input: ConversationScopedInput): Promise<ConversationGitBinding>;
  resetCliSession?(input: ConversationScopedInput): Promise<void>;
}


