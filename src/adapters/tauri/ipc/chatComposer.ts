import type {
  ChatComposerAttachment,
  ChatComposerContext,
  ChatComposerModeId,
  ChatComposerModelOption,
  ChatComposerScopeInput,
  CreateAndSendChatMessageInput,
  SendChatMessageInput,
} from '../../../domain/chatComposer';
import type { ConversationSummaryIpcDto } from './conversation';
import type { TaskConstraint } from '../../../domain/autoWork';

export type ChatComposerModeIdIpcDto = ChatComposerModeId;

export interface ChatComposerModelOptionIpcDto {
  id: string;
  providerId: string;
  label: string;
  description: string;
  credentialReady: boolean;
}

export interface ChatComposerModeOptionIpcDto {
  id: ChatComposerModeIdIpcDto;
  label: string;
  description: string;
}

export interface ChatComposerWorkingDirectoryIpcDto {
  path: string;
  label: string;
}

export type ChatComposerAttachmentIpcDto = ChatComposerAttachment;

export interface ChatComposerContextIpcDto {
  workingDirectory: string;
  modelId: string;
  modeId: ChatComposerModeIdIpcDto;
  taskConstraint?: TaskConstraint;
  attachments: ChatComposerAttachmentIpcDto[];
}

export interface ChatComposerConfigurationIpcDto {
  workspacePath: string;
  conversationId: string;
  models: ChatComposerModelOptionIpcDto[];
  defaultModelId: string;
  modes: ChatComposerModeOptionIpcDto[];
  workingDirectories: ChatComposerWorkingDirectoryIpcDto[];
  attachmentCandidates: ChatComposerAttachmentIpcDto[];
  defaultContext: ChatComposerContextIpcDto;
}

export interface ChatMessageIpcDto {
  id: string;
  workspacePath: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  sequence: number;
  assistant?: unknown;
}

export interface SendMessageResultIpcDto {
  workspacePath: string;
  conversationId: string;
  message: ChatMessageIpcDto;
  acceptedContext: ChatComposerContextIpcDto;
}

export interface CreateAndSendMessageResultIpcDto {
  conversation: ConversationSummaryIpcDto;
  sendResult: SendMessageResultIpcDto;
}

export interface ChatComposerScopeIpcArgs extends Record<string, unknown> {
  input: ChatComposerScopeInput;
}

export interface SendMessageIpcArgs extends Record<string, unknown> {
  input: SendChatMessageInput;
}

export interface CreateAndSendMessageIpcArgs extends Record<string, unknown> {
  input: CreateAndSendChatMessageInput;
}

export type { ChatComposerContext, ChatComposerModelOption };
