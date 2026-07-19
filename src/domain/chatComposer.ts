import type { ChatMessage } from './chatTranscript';

export type ChatComposerModeId = 'agent' | 'plan' | 'ask';

export interface ChatComposerModelOption {
  id: string;
  providerId: string;
  label: string;
  description: string;
}

export interface ChatComposerModelCatalog {
  models: ChatComposerModelOption[];
  defaultModelId: string;
}

export interface ChatComposerModeOption {
  id: ChatComposerModeId;
  label: string;
  description: string;
}

export interface ChatComposerWorkingDirectoryOption {
  path: string;
  label: string;
}

export interface ChatComposerAttachment {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ChatComposerContext {
  workingDirectory: string;
  modelId: string;
  modeId: ChatComposerModeId;
  attachments: ChatComposerAttachment[];
}

export interface ChatComposerScopeInput {
  workspacePath: string;
  conversationId: string;
}

export interface ChatComposerConfiguration extends ChatComposerScopeInput {
  models: ChatComposerModelOption[];
  modes: ChatComposerModeOption[];
  workingDirectories: ChatComposerWorkingDirectoryOption[];
  attachmentCandidates: ChatComposerAttachment[];
  defaultContext: ChatComposerContext;
}

export interface SendChatMessageInput extends ChatComposerScopeInput {
  content: string;
  context: ChatComposerContext;
}

export interface SendChatMessageResult extends ChatComposerScopeInput {
  message: ChatMessage;
  acceptedContext: ChatComposerContext;
}

export const MAX_CHAT_MESSAGE_LENGTH = 12_000;
export const MAX_COMPOSER_ATTACHMENTS = 4;
export const MAX_COMPOSER_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export function chatComposerScopeInput(
  workspacePath: string,
  conversationId: string,
): ChatComposerScopeInput {
  return { workspacePath, conversationId };
}

export function chatComposerScopeKey(workspacePath: string, conversationId: string): string {
  return `${workspacePath}\u0000${conversationId}`;
}

export function sendChatMessageInput(
  workspacePath: string,
  conversationId: string,
  content: string,
  context: ChatComposerContext,
): SendChatMessageInput {
  return {
    workspacePath,
    conversationId,
    content,
    context: cloneChatComposerContext(context),
  };
}

export function cloneChatComposerContext(context: ChatComposerContext): ChatComposerContext {
  return {
    ...context,
    attachments: context.attachments.map((attachment) => ({ ...attachment })),
  };
}
