import type { ChatComposerService } from '../../contracts/ChatComposerService';
import type {
  ChatComposerConfiguration,
  ChatComposerScopeInput,
  SendChatMessageInput,
  SendChatMessageResult,
} from '../../domain/chatComposer';
import { AppError } from '../../shared/types';

export class ChatComposerController {
  private activeWorkspacePath: string | null = null;
  private activeConversationId: string | null = null;
  private configurationEpoch = 0;
  private sendEpoch = 0;

  constructor(private readonly service: ChatComposerService) {}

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
}

function validateConfiguration(
  configuration: ChatComposerConfiguration,
  input: ChatComposerScopeInput,
): void {
  const defaultContext = configuration.defaultContext;
  const valid = configuration.workspacePath === input.workspacePath &&
    configuration.conversationId === input.conversationId &&
    configuration.models.some((model) => model.id === defaultContext.modelId) &&
    configuration.modes.some((mode) => mode.id === defaultContext.modeId) &&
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
