import type {
  ChatComposerConfiguration,
  ChatComposerScopeInput,
  CreateAndSendChatMessageInput,
  CreateAndSendChatMessageResult,
  SendChatMessageInput,
  SendChatMessageResult,
} from '../domain/chatComposer';

export interface ChatComposerService {
  loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration>;
  createAndSendMessage(input: CreateAndSendChatMessageInput): Promise<CreateAndSendChatMessageResult>;
  sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult>;
}
