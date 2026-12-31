import type { ChatComposerService } from '../contracts/ChatComposerService';
import {
  cloneChatComposerContext,
  PENDING_CONVERSATION_ID,
  type ChatComposerAttachment,
  type ChatComposerConfiguration,
  type ChatComposerScopeInput,
  type CreateAndSendChatMessageInput,
  type CreateAndSendChatMessageResult,
  type SendChatMessageInput,
  type SendChatMessageResult,
  type StageClipboardImageInput,
} from '../domain/chatComposer';
import { MockChatMessageStore, type ChatMessageStore } from '../mocks/chatMessageStore';
import {
  cloneChatComposerConfiguration,
  createChatComposerConfigurationFixture,
  createComposerUserMessageFixture,
  createStagedClipboardAttachmentFixture,
} from '../mocks/fixtures/chatComposerFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { canonicalizeChatSubmission, requireChatText } from '../mocks/chatComposerValidation';
import { MockProviderModelStore, type ProviderModelCatalogSource } from '../mocks/MockProviderModelStore';
import { conversationTitleFromFirstMessage } from '../domain/conversation';
import { createConversationFixture } from '../mocks/fixtures/conversationFixtures';
import { MockConversationCatalogState } from './MockConversationCatalogService';

export class MockChatComposerService implements ChatComposerService {
  private readonly stagedAttachments = new Map<string, ChatComposerAttachment[]>();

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

  async stageClipboardImage(input: StageClipboardImageInput): Promise<ChatComposerAttachment> {
    await this.prepare('chatComposer.stageClipboardImage', 25);
    const workspacePath = requireChatText(input.workspacePath, 'workspace path');
    const dataBase64 = requireChatText(input.dataBase64, 'image payload');
    const approxBytes = Math.max(Math.floor((dataBase64.length * 3) / 4), 16);
    const staged = createStagedClipboardAttachmentFixture(
      this.runtime.nextId('clipboard-image'),
      workspacePath,
      input.mimeType,
      approxBytes,
      input.fileName,
    );
    const existing = this.stagedAttachments.get(workspacePath) ?? [];
    this.stagedAttachments.set(workspacePath, existing.concat(staged));
    return staged;
  }

  async sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult> {
    await this.prepare('chatComposer.sendMessage', 70);
    const workspacePath = requireChatText(input.workspacePath, 'workspace path');
    const conversationId = requireChatText(input.conversationId, 'conversation ID');
    const configuration = this.withStagedCandidates(
      workspacePath,
      createChatComposerConfigurationFixture(
        workspacePath,
        conversationId,
        this.modelCatalog.getComposerCatalog(),
      ),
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
    const configuration = this.withStagedCandidates(
      workspacePath,
      createChatComposerConfigurationFixture(
        workspacePath,
        PENDING_CONVERSATION_ID,
        this.modelCatalog.getComposerCatalog(),
      ),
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
    this.stagedAttachments.clear();
  }

  private withStagedCandidates(
    workspacePath: string,
    configuration: ChatComposerConfiguration,
  ): ChatComposerConfiguration {
    const staged = this.stagedAttachments.get(workspacePath);
    if (!staged || staged.length === 0) {
      return configuration;
    }
    return {
      ...configuration,
      attachmentCandidates: configuration.attachmentCandidates.concat(staged),
    };
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
