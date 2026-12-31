import type { ConversationSummary } from './conversation';
import type { ChatMessage } from './chatTranscript';
import type { TaskConstraint } from './autoWork';

/**
 * Deprecated read-only identifier used by pre Auto Work transcripts and queue
 * records. New composer submissions must not include it.
 */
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

/** @deprecated legacy mode catalog accepted only while reading old payloads. */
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
  /** @deprecated legacy queue/transcript compatibility only. */
  modeId?: ChatComposerModeId;
  /** One-request Auto Work constraint. Omitted means Auto + Auto review. */
  taskConstraint?: TaskConstraint;
  attachments: ChatComposerAttachment[];
}

export interface ChatComposerScopeInput {
  workspacePath: string;
  conversationId: string;
}

export interface ChatComposerConfiguration extends ChatComposerScopeInput {
  models: ChatComposerModelOption[];
  /** @deprecated legacy configuration field; empty for new Auto Work backends. */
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

export interface StageClipboardImageInput {
  workspacePath: string;
  mimeType: string;
  dataBase64: string;
  fileName?: string;
}

export const MAX_CHAT_MESSAGE_LENGTH = 12_000;
export const MAX_COMPOSER_ATTACHMENTS = 4;
export const MAX_COMPOSER_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const DEFAULT_AUTO_WORK_TASK_CONSTRAINT: TaskConstraint = {
  requestedAction: 'auto',
  reviewPolicy: 'auto',
};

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

export function stageClipboardImageInput(
  workspacePath: string,
  mimeType: string,
  dataBase64: string,
  fileName?: string,
): StageClipboardImageInput {
  return {
    workspacePath,
    mimeType,
    dataBase64,
    ...(fileName ? { fileName } : {}),
  };
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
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
