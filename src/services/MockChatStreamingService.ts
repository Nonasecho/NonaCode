import type { ChatStreamingService } from '../contracts/ChatStreamingService';
import type {
  ChatResponseActionInput,
  ChatStreamingListener,
  ChatStreamingResult,
  ChatStreamingUpdateKind,
  StartChatResponseInput,
} from '../domain/chatStreaming';
import type { ChatMessage } from '../domain/chatTranscript';
import { MockChatMessageStore, type ChatMessageStore } from '../mocks/chatMessageStore';
import { createChatComposerConfigurationFixture } from '../mocks/fixtures/chatComposerFixtures';
import {
  applyChatStreamingEventFixture,
  createActiveChatStreamingRunFixture,
  createChatAssistantMessageFixture,
  createChatStreamingPlanFixture,
  createChatStreamingResultFixture,
  createChatStreamingUpdateFixture,
  createFailedChatAssistantMessageFixture,
  createRetryChatAssistantMessageFixture,
  createStoppedChatAssistantMessageFixture,
  type ActiveChatStreamingRunFixture,
  type ChatStreamingFixtureEvent,
} from '../mocks/fixtures/chatStreamingFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockChatStreamingService implements ChatStreamingService {
  private readonly activeRuns = new Map<string, ActiveChatStreamingRunFixture>();
  private generation = 0;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageStore: ChatMessageStore = new MockChatMessageStore(),
  ) {}

  async startResponse(
    input: StartChatResponseInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult> {
    await this.prepare('chatStreaming.start', 30);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const triggerMessageId = requireText(input.triggerMessageId, 'trigger message ID');
    const trigger = this.requireTrigger(workspacePath, conversationId, triggerMessageId);
    this.validateModelAndMode(workspacePath, conversationId, input.modelId, input.modeId);
    this.assertScopeIdle(workspacePath, conversationId);
    if (this.messageStore.listMessages().some((message) =>
      message.workspacePath === workspacePath &&
      message.conversationId === conversationId &&
      message.assistant?.triggerMessageId === triggerMessageId
    )) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response already exists for the trigger message');
    }

    const now = this.runtime.isoNow();
    const message = this.messageStore.append(createChatAssistantMessageFixture(
      this.runtime.nextId('message-assistant'),
      this.runtime.nextId('assistant-run'),
      workspacePath,
      conversationId,
      triggerMessageId,
      input.modelId,
      input.modeId,
      now,
      this.messageStore.nextSequence(workspacePath, conversationId),
    ));
    return this.beginRun(message, trigger.content, onUpdate, 'started');
  }

  async stopResponse(input: ChatResponseActionInput): Promise<ChatStreamingResult> {
    await this.prepare('chatStreaming.stop', 15);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const assistantMessageId = requireText(input.assistantMessageId, 'assistant message ID');
    const active = this.activeRuns.get(assistantMessageId);
    if (
      !active ||
      active.workspacePath !== workspacePath ||
      active.conversationId !== conversationId ||
      !active.completion
    ) {
      throw new AppError('NOT_FOUND', 'Active assistant response not found');
    }
    if (active.stopRequested) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response stop is already pending');
    }
    active.stopRequested = true;
    return active.completion;
  }

  async retryResponse(
    input: ChatResponseActionInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult> {
    await this.prepare('chatStreaming.retry', 25);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const assistantMessageId = requireText(input.assistantMessageId, 'assistant message ID');
    this.assertScopeIdle(workspacePath, conversationId);
    const current = this.messageStore.getMessage(workspacePath, conversationId, assistantMessageId);
    if (!current?.assistant || current.role !== 'assistant') {
      throw new AppError('NOT_FOUND', 'Assistant response not found');
    }
    if (current.assistant.status !== 'stopped' && current.assistant.status !== 'failed') {
      throw new AppError('VALIDATION_ERROR', 'Only stopped or failed assistant responses can be retried');
    }
    const trigger = this.requireTrigger(workspacePath, conversationId, current.assistant.triggerMessageId);
    const retryMessage = this.messageStore.replaceAssistantMessage(
      createRetryChatAssistantMessageFixture(
        current,
        this.runtime.nextId('assistant-run'),
        this.runtime.isoNow(),
      ),
    );
    return this.beginRun(retryMessage, trigger.content, onUpdate, 'retryStarted');
  }

  reset(): void {
    this.generation += 1;
    this.activeRuns.clear();
    this.messageStore.reset();
  }

  private beginRun(
    message: ChatMessage,
    triggerContent: string,
    onUpdate: ChatStreamingListener,
    startKind: 'started' | 'retryStarted',
  ): Promise<ChatStreamingResult> {
    const assistant = requireAssistant(message);
    const active = createActiveChatStreamingRunFixture(message, ++this.generation);
    const plan = createChatStreamingPlanFixture(triggerContent, assistant.attempt);
    const completion = this.executeRun(active, message, plan.events, onUpdate, startKind);
    active.completion = completion;
    this.activeRuns.set(message.id, active);
    return completion;
  }

  private async executeRun(
    active: ActiveChatStreamingRunFixture,
    initialMessage: ChatMessage,
    events: readonly ChatStreamingFixtureEvent[],
    onUpdate: ChatStreamingListener,
    startKind: 'started' | 'retryStarted',
  ): Promise<ChatStreamingResult> {
    let current = initialMessage;
    this.emit(onUpdate, startKind, current);
    try {
      for (const event of events) {
        await this.runtime.delay(event.delayMs);
        const registered = this.activeRuns.get(active.assistantMessageId);
        if (registered?.generation !== active.generation) {
          return createChatStreamingResultFixture(current);
        }
        if (active.stopRequested) {
          current = this.messageStore.replaceAssistantMessage(
            createStoppedChatAssistantMessageFixture(current, this.runtime.isoNow()),
          );
          this.runtime.logEvent('chatStreaming.stopped');
          this.emit(onUpdate, 'stopped', current);
          return createChatStreamingResultFixture(current);
        }
        this.runtime.logEvent(`chatStreaming.${event.kind}`);
        this.runtime.maybeThrow(`chatStreaming.${event.kind}`);
        current = this.messageStore.replaceAssistantMessage(
          applyChatStreamingEventFixture(current, event, this.runtime.isoNow()),
        );
        this.emit(onUpdate, event.kind, current);
        if (event.kind === 'completed' || event.kind === 'failed') {
          return createChatStreamingResultFixture(current);
        }
      }
      current = this.messageStore.replaceAssistantMessage(
        createFailedChatAssistantMessageFixture(
          current,
          'Mock assistant response ended without a terminal event',
          this.runtime.isoNow(),
        ),
      );
      this.emit(onUpdate, 'failed', current);
      return createChatStreamingResultFixture(current);
    } catch (cause) {
      current = this.messageStore.replaceAssistantMessage(
        createFailedChatAssistantMessageFixture(current, String(cause), this.runtime.isoNow()),
      );
      this.runtime.logEvent('chatStreaming.failed');
      this.emit(onUpdate, 'failed', current);
      return createChatStreamingResultFixture(current);
    } finally {
      const registered = this.activeRuns.get(active.assistantMessageId);
      if (registered?.generation === active.generation) {
        this.activeRuns.delete(active.assistantMessageId);
      }
    }
  }

  private emit(
    listener: ChatStreamingListener,
    kind: ChatStreamingUpdateKind,
    message: ChatMessage,
  ): void {
    listener(createChatStreamingUpdateFixture(kind, message));
  }

  private requireTrigger(
    workspacePath: string,
    conversationId: string,
    triggerMessageId: string,
  ): ChatMessage {
    const trigger = this.messageStore.getMessage(workspacePath, conversationId, triggerMessageId);
    if (!trigger || trigger.role !== 'user') {
      throw new AppError('NOT_FOUND', 'Trigger user message not found');
    }
    return trigger;
  }

  private validateModelAndMode(
    workspacePath: string,
    conversationId: string,
    modelId: string,
    modeId: StartChatResponseInput['modeId'],
  ): void {
    const configuration = createChatComposerConfigurationFixture(workspacePath, conversationId);
    if (!configuration.models.some((model) => model.id === modelId)) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response model is not available');
    }
    if (!configuration.modes.some((mode) => mode.id === modeId)) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response mode is not available');
    }
  }

  private assertScopeIdle(workspacePath: string, conversationId: string): void {
    if ([...this.activeRuns.values()].some((active) =>
      active.workspacePath === workspacePath && active.conversationId === conversationId
    )) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response is already active in this scope');
    }
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}

function requireAssistant(message: ChatMessage) {
  if (!message.assistant || message.role !== 'assistant') {
    throw new AppError('VALIDATION_ERROR', 'Assistant response metadata is required');
  }
  return message.assistant;
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new AppError('VALIDATION_ERROR', `${field} is required`);
  }
  return normalized;
}
