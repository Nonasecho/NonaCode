import type { ChatComposerService } from '../contracts/ChatComposerService';
import {
  cloneChatComposerContext,
  PENDING_CONVERSATION_ID,
  type ChatComposerConfiguration,
  type ChatComposerScopeInput,
  type CreateAndSendChatMessageInput,
  type CreateAndSendChatMessageResult,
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
import { conversationTitleFromFirstMessage } from '../domain/conversation';
import { createConversationFixture } from '../mocks/fixtures/conversationFixtures';
import { MockConversationCatalogState } from './MockConversationCatalogService';

export class MockChatComposerService implements ChatComposerService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageStore: ChatMessageStore = new MockChatMessageStore(),
    private readonly modelCatalog: ProviderModelCatalogSource = new MockProviderModelStore(runtime),
    private readonly conversationCatalog: MockConversationCatalogState = new MockConversationCatalogState(),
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

  async createAndSendMessage(
    input: CreateAndSendChatMessageInput,
  ): Promise<CreateAndSendChatMessageResult> {
    await this.prepare('chatComposer.createAndSendMessage', 70);
    const workspacePath = requireChatText(input.workspacePath, 'workspace path');
    const configuration = createChatComposerConfigurationFixture(
      workspacePath,
      PENDING_CONVERSATION_ID,
      this.modelCatalog.getComposerCatalog(),
    );
    const submission = canonicalizeChatSubmission({
      ...input,
      workspacePath,
      conversationId: PENDING_CONVERSATION_ID,
    }, configuration);
    const now = this.runtime.isoNow();
    // The preview mirrors the backend's first-message write
    // (`chat_composer::create_and_send_message`), so the sidebar marquee has
    // the same text in Mock and Tauri runtimes.
    const conversation = createConversationFixture(
      this.runtime.nextId('mock-conversation'),
      workspacePath,
      conversationTitleFromFirstMessage(submission.content),
      now,
      submission.content,
    );

    return this.conversationCatalog.createAtomically(conversation, () => {
      const message = createComposerUserMessageFixture(
        this.runtime.nextId('message-user'),
        workspacePath,
        conversation.id,
        submission.content,
        now,
        this.messageStore.nextSequence(workspacePath, conversation.id),
      );
      const stored = this.messageStore.append(message);
      return {
        conversation: { ...conversation },
        sendResult: {
          workspacePath,
          conversationId: conversation.id,
          message: { ...stored },
          acceptedContext: cloneChatComposerContext(submission.acceptedContext),
        },
      };
    });
  }

  reset(): void {
    this.messageStore.reset();
    this.conversationCatalog.reset();
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
