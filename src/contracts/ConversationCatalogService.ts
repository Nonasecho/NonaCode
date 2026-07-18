import type {
  ConversationDeleteResult,
  ConversationListInput,
  ConversationPage,
  ConversationScopedInput,
  ConversationSummary,
  CreateConversationInput,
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
}
