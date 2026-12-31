import type { ChatComposerService } from '../../contracts/ChatComposerService';
import {
  PENDING_CONVERSATION_ID,
  type ChatComposerAttachment,
  type ChatComposerConfiguration,
  type ChatComposerScopeInput,
  type CreateAndSendChatMessageInput,
  type CreateAndSendChatMessageResult,
  type SendChatMessageInput,
  type SendChatMessageResult,
  type StageClipboardImageInput,
} from '../../domain/chatComposer';
import { AppError } from '../../shared/types';

export class ChatComposerController {
  private activeWorkspacePath: string | null = null;
  private activeConversationId: string | null = null;
  private configurationEpoch = 0;
  private sendEpoch = 0;

  constructor(private readonly service: ChatComposerService) {}

  get canStageClipboardImage(): boolean {
    return typeof this.service.stageClipboardImage === 'function';
  }

  setActiveScope(workspacePath: string | null, conversationId: string | null): void {
    if (workspacePath === this.activeWorkspacePath && conversationId === this.activeConversationId) {
      return;
    }
    this.activeWorkspacePath = workspacePath;
    this.activeConversationId = conversationId;
    this.configurationEpoch += 1;
    this.sendEpoch += 1;
  }

  cancelPending(): void {
    this.configurationEpoch += 1;
    this.sendEpoch += 1;
  }

  async stageClipboardImage(
    input: StageClipboardImageInput,
  ): Promise<ChatComposerAttachment | null> {
    if (!this.service.stageClipboardImage) {
      return null;
    }
    if (input.workspacePath !== this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Clipboard image request is outside the active workspace');
    }
    const snapshotWorkspace = this.activeWorkspacePath;
    const snapshotConversation = this.activeConversationId;
    const staged = await this.service.stageClipboardImage(input);
    if (
      this.activeWorkspacePath !== snapshotWorkspace ||
      this.activeConversationId !== snapshotConversation
    ) {
      return null;
    }
    return staged;
  }

  async loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration | null> {
    this.assertActiveScope(input);
    const epoch = ++this.configurationEpoch;
    try {
      const configuration = await this.service.loadConfiguration(input);
      if (!this.isCurrent(epoch, 'configuration', input)) {
        return null;
      }
      validateConfiguration(configuration, input);
      return configuration;
    } catch (error) {
      if (!this.isCurrent(epoch, 'configuration', input)) {
        return null;
      }
      throw error;
    }
  }

  async sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.sendEpoch;
    try {
      const result = await this.service.sendMessage(input);
      if (!this.isCurrent(epoch, 'send', input)) {
        return null;
      }
      validateSendResult(result, input);
      return result;
    } catch (error) {
      if (!this.isCurrent(epoch, 'send', input)) {
        return null;
      }
      throw error;
    }
  }

  async createAndSendMessage(
    input: CreateAndSendChatMessageInput,
  ): Promise<CreateAndSendChatMessageResult | null> {
    if (
      input.workspacePath !== this.activeWorkspacePath ||
      this.activeConversationId !== PENDING_CONVERSATION_ID
    ) {
      throw new AppError('VALIDATION_ERROR', 'Chat composer request is outside the pending scope');
    }
    const epoch = ++this.sendEpoch;
    try {
      const result = await this.service.createAndSendMessage(input);
      if (!this.isCurrentPending(epoch, input.workspacePath)) return null;
      validateCreateAndSendResult(result, input);
      return result;
    } catch (error) {
      if (!this.isCurrentPending(epoch, input.workspacePath)) return null;
      throw error;
    }
  }

  private assertActiveScope(input: ChatComposerScopeInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath ||
      input.conversationId !== this.activeConversationId
    ) {
      throw new AppError('VALIDATION_ERROR', 'Chat composer request is outside the active scope');
    }
  }

  private isCurrent(
    epoch: number,
    kind: 'configuration' | 'send',
    input: ChatComposerScopeInput,
  ): boolean {
    const currentEpoch = kind === 'configuration' ? this.configurationEpoch : this.sendEpoch;
    return epoch === currentEpoch &&
      input.workspacePath === this.activeWorkspacePath &&
      input.conversationId === this.activeConversationId;
  }

  private isCurrentPending(epoch: number, workspacePath: string): boolean {
    return epoch === this.sendEpoch &&
      workspacePath === this.activeWorkspacePath &&
      this.activeConversationId === PENDING_CONVERSATION_ID;
  }
}

function validateConfiguration(
  configuration: ChatComposerConfiguration,
  input: ChatComposerScopeInput,
): void {
  const defaultContext = configuration.defaultContext;
  // The default model must exist in the catalog; credential readiness is
  // deliberately not required here (the composer guides the user to provider
  // settings when no model with a stored credential is available). An empty
  // catalog with an empty defaultContext.modelId is a legitimate unconfigured
  // state, not a malformed payload.
  const modelValid = configuration.models.length === 0
    ? defaultContext.modelId === ''
    : configuration.models.some((model) => model.id === defaultContext.modelId);
  const valid = configuration.workspacePath === input.workspacePath &&
    configuration.conversationId === input.conversationId &&
    modelValid &&
    configuration.workingDirectories.some((directory) => directory.path === defaultContext.workingDirectory) &&
    defaultContext.attachments.length === 0;
  if (!valid) {
    throw new AppError('IPC_ERROR', 'Chat composer service returned an invalid configuration');
  }
}

function validateSendResult(result: SendChatMessageResult, input: SendChatMessageInput): void {
  const message = result.message;
  const valid = result.workspacePath === input.workspacePath &&
    result.conversationId === input.conversationId &&
    message.workspacePath === input.workspacePath &&
    message.conversationId === input.conversationId &&
    message.role === 'user' &&
    message.content === input.content.trim() &&
    message.sequence > 0;
  if (!valid) {
    throw new AppError('IPC_ERROR', 'Chat composer service returned an invalid send result');
  }
}

function validateCreateAndSendResult(
  result: CreateAndSendChatMessageResult,
  input: CreateAndSendChatMessageInput,
): void {
  const conversation = result.conversation;
  if (
    !conversation.id ||
    conversation.workspacePath !== input.workspacePath ||
    result.sendResult.conversationId !== conversation.id
  ) {
    throw new AppError('IPC_ERROR', 'Chat composer service returned an invalid atomic send result');
  }
  validateSendResult(result.sendResult, {
    workspacePath: input.workspacePath,
    conversationId: conversation.id,
    content: input.content,
    context: input.context,
  });
}
