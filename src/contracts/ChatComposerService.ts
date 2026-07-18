import type {
  ChatComposerConfiguration,
  ChatComposerScopeInput,
  SendChatMessageInput,
  SendChatMessageResult,
} from '../domain/chatComposer';

export interface ChatComposerService {
  loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration>;
  sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult>;
}
