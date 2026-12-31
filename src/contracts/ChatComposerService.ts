import type {
  ChatComposerAttachment,
  ChatComposerConfiguration,
  ChatComposerScopeInput,
  CreateAndSendChatMessageInput,
  CreateAndSendChatMessageResult,
  SendChatMessageInput,
  SendChatMessageResult,
  StageClipboardImageInput,
} from '../domain/chatComposer';

export interface ChatComposerService {
  loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration>;
  createAndSendMessage(input: CreateAndSendChatMessageInput): Promise<CreateAndSendChatMessageResult>;
  sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult>;
  stageClipboardImage?(input: StageClipboardImageInput): Promise<ChatComposerAttachment>;
}
