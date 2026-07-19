import type { ChatComposerService } from '../contracts/ChatComposerService';
import {
  cloneChatComposerContext,
  type ChatComposerConfiguration,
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
import { canonicalizeChatSubmission, requireChatText } from '../mocks/chatComposerValidation';
import { MockProviderModelStore, type ProviderModelCatalogSource } from '../mocks/MockProviderModelStore';

export class MockChatComposerService implements ChatComposerService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageStore: ChatMessageStore = new MockChatMessageStore(),
    private readonly modelCatalog: ProviderModelCatalogSource = new MockProviderModelStore(runtime),
  ) {}

  async loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration> {
    await this.prepare('chatComposer.loadConfiguration', 45);
    const workspacePath = requireChatText(input.workspacePath, 'workspace path');
    const conversationId = requireChatText(input.conversationId, 'conversation ID');
    return cloneChatComposerConfiguration(createChatComposerConfigurationFixture(
      workspacePath,
      conversationId,
      this.modelCatalog.getComposerCatalog(),
    ));
  }

  async sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult> {
    await this.prepare('chatComposer.sendMessage', 70);
    const workspacePath = requireChatText(input.workspacePath, 'workspace path');
    const conversationId = requireChatText(input.conversationId, 'conversation ID');
    const configuration = createChatComposerConfigurationFixture(
      workspacePath,
      conversationId,
      this.modelCatalog.getComposerCatalog(),
    );
    const submission = canonicalizeChatSubmission(input, configuration);
    const { content, acceptedContext } = submission;
    const message = createComposerUserMessageFixture(
      this.runtime.nextId('message-user'),
      submission.workspacePath,
      submission.conversationId,
      content,
      this.runtime.isoNow(),
      this.messageStore.nextSequence(submission.workspacePath, submission.conversationId),
    );
    const stored = this.messageStore.append(message);
    return {
      workspacePath: submission.workspacePath,
      conversationId: submission.conversationId,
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
