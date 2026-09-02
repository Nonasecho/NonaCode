import type { ConversationSummary } from './conversation';
import type { ChatMessage } from './chatTranscript';
import type { TaskConstraint } from './autoWork';

export type ChatComposerModeId = 'agent' | 'plan' | 'ask';

export interface ChatComposerModelOption {
  id: string;
  providerId: string;
  label: string;
  description: string;
  /** Whether the provider credential is available so the model can serve a response. */
  credentialReady: boolean;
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
  taskConstraint?: TaskConstraint;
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

export interface CreateAndSendChatMessageInput {
  workspacePath: string;
  content: string;
  context: ChatComposerContext;
}

export interface CreateAndSendChatMessageResult {
  conversation: ConversationSummary;
  sendResult: SendChatMessageResult;
}

export const MAX_CHAT_MESSAGE_LENGTH = 12_000;
export const MAX_COMPOSER_ATTACHMENTS = 4;
export const MAX_COMPOSER_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/**
 * 待发模式（工作空间已就绪、尚无会话）使用的合成会话 id。
 * 配置加载只做非空校验、不校验会话存在，因此合成 id 可用于加载编辑器配置；
 * 真正发送由 onPendingSubmit 编排原子创建与首条消息写入。
 * 真实会话 id 为 uuid，不会与该值冲突。
 */
export const PENDING_CONVERSATION_ID = '__pending__';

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

export function createAndSendChatMessageInput(
  workspacePath: string,
  content: string,
  context: ChatComposerContext,
): CreateAndSendChatMessageInput {
  return {
    workspacePath,
    content,
    context: cloneChatComposerContext(context),
  };
}

export function cloneChatComposerContext(context: ChatComposerContext): ChatComposerContext {
  return {
    ...context,
    ...(context.taskConstraint === undefined
      ? {}
      : { taskConstraint: { ...context.taskConstraint } }),
    attachments: context.attachments.map((attachment) => ({ ...attachment })),
  };
}
