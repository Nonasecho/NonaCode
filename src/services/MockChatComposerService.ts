import type { ChatComposerService } from '../contracts/ChatComposerService';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_COMPOSER_ATTACHMENTS,
  MAX_COMPOSER_ATTACHMENT_BYTES,
  cloneChatComposerContext,
  type ChatComposerConfiguration,
  type ChatComposerContext,
  type ChatComposerScopeInput,
  type SendChatMessageInput,
  type SendChatMessageResult,
} from '../domain/chatComposer';
import { MockChatMessageStore, type ChatMessageStore } from '../mocks/chatMessageStore';
import {
  cloneChatComposerConfiguration,
  createChatComposerConfigurationFixture,
  createComposerUserMessageFixture,
} from '../mocks/fixtures/chatComposerFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockChatComposerService implements ChatComposerService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageStore: ChatMessageStore = new MockChatMessageStore(),
  ) {}

  async loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration> {
    await this.prepare('chatComposer.loadConfiguration', 45);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    return cloneChatComposerConfiguration(createChatComposerConfigurationFixture(workspacePath, conversationId));
  }

  async sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult> {
    await this.prepare('chatComposer.sendMessage', 70);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const content = requireText(input.content, 'message content');
    if (content.length > MAX_CHAT_MESSAGE_LENGTH) {
      throw new AppError('VALIDATION_ERROR', `Message content cannot exceed ${MAX_CHAT_MESSAGE_LENGTH} characters`);
    }

    const configuration = createChatComposerConfigurationFixture(workspacePath, conversationId);
    const acceptedContext = validateContext(input.context, configuration);
    const message = createComposerUserMessageFixture(
      this.runtime.nextId('message-user'),
      workspacePath,
      conversationId,
      content,
      this.runtime.isoNow(),
      this.messageStore.nextSequence(workspacePath, conversationId),
    );
    const stored = this.messageStore.append(message);
    return {
      workspacePath,
      conversationId,
      message: { ...stored },
      acceptedContext: cloneChatComposerContext(acceptedContext),
    };
  }

  reset(): void {
    this.messageStore.reset();
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}

function validateContext(
  context: ChatComposerContext,
  configuration: ChatComposerConfiguration,
): ChatComposerContext {
  const workingDirectory = configuration.workingDirectories.find(
    (directory) => directory.path === context.workingDirectory,
  );
  if (!workingDirectory) {
    throw new AppError('VALIDATION_ERROR', 'Working directory is outside the current composer configuration');
  }
  const model = configuration.models.find((option) => option.id === context.modelId);
  if (!model) {
    throw new AppError('VALIDATION_ERROR', 'Composer model is not available');
  }
  const mode = configuration.modes.find((option) => option.id === context.modeId);
  if (!mode) {
    throw new AppError('VALIDATION_ERROR', 'Composer mode is not available');
  }
  if (context.attachments.length > MAX_COMPOSER_ATTACHMENTS) {
    throw new AppError('VALIDATION_ERROR', `Composer supports at most ${MAX_COMPOSER_ATTACHMENTS} attachments`);
  }

  const attachmentIds = new Set<string>();
  const attachments = context.attachments.map((attachment) => {
    if (attachmentIds.has(attachment.id)) {
      throw new AppError('VALIDATION_ERROR', `Duplicate composer attachment: ${attachment.id}`);
    }
    attachmentIds.add(attachment.id);
    const candidate = configuration.attachmentCandidates.find((item) => item.id === attachment.id);
    if (!candidate) {
      throw new AppError('VALIDATION_ERROR', `Composer attachment is not available: ${attachment.id}`);
    }
    return { ...candidate };
  });

  const totalBytes = attachments.reduce((total, attachment) => total + attachment.sizeBytes, 0);
  if (totalBytes > MAX_COMPOSER_ATTACHMENT_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'Composer attachments exceed the 25 MiB limit');
  }

  return {
    workingDirectory: workingDirectory.path,
    modelId: model.id,
    modeId: mode.id,
    attachments,
  };
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new AppError('VALIDATION_ERROR', `${field} is required`);
  }
  return normalized;
}
