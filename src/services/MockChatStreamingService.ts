import type { ChatStreamingService } from '../contracts/ChatStreamingService';
import type { ChatToolApprovalService } from '../contracts/ChatToolApprovalService';
import type {
  ChatResponseActionInput,
  ChatStreamingListener,
  ChatStreamingResult,
  ChatStreamingUpdateKind,
  StartChatResponseInput,
} from '../domain/chatStreaming';
import { isTerminalChatAssistantStatus } from '../domain/chatStreaming';
import {
  type ChatToolDecision,
  type ChatToolDecisionInput,
  type ChatToolDecisionResult,
  type ChatToolFollowInput,
  type ChatToolScopeInput,
  type ChatToolScopeState,
} from '../domain/chatTools';
import { cloneChatMessage, type ChatMessage } from '../domain/chatTranscript';
import type { ChatComposerModeId } from '../domain/chatComposer';
import { DEFAULT_AUTO_WORK_TASK_CONSTRAINT } from '../domain/chatComposer';
import type { TaskConstraint } from '../domain/autoWork';
import { LEGACY_COMPOSER_MODE_IDS } from '../mocks/chatComposerValidation';
import { MockChatMessageStore, type ChatMessageStore } from '../mocks/chatMessageStore';
import { createChatComposerConfigurationFixture } from '../mocks/fixtures/chatComposerFixtures';
import { MockProviderModelStore, type ProviderModelCatalogSource } from '../mocks/MockProviderModelStore';
import {
  applyChatStreamingEventFixture,
  createActiveChatStreamingRunFixture,
  createChatAssistantMessageFixture,
  createChatStreamingPlanFixture,
  createChatStreamingResultFixture,
  createChatStreamingRunStepFixture,
  createChatStreamingUpdateFixture,
  createDecidedChatToolMessageFixture,
  createFailedChatAssistantMessageFixture,
  createFinishedChatToolMessageFixture,
  createRequestedChatToolMessageFixture,
  createRetryChatAssistantMessageFixture,
  createRunningChatToolMessageFixture,
  createStoppedChatAssistantMessageFixture,
  type ActiveChatStreamingRunFixture,
  type ChatStreamingFixtureEvent,
  type ChatStreamingPlanFixture,
  type ChatStreamingRunStepFixture,
  type ChatStreamingToolPlanFixture,
} from '../mocks/fixtures/chatStreamingFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

type ApprovalResolution = ChatToolDecision | 'cancel';

interface ApprovalGate {
  callId: string;
  runId: string;
  attempt: number;
  settled: boolean;
  promise: Promise<ApprovalResolution>;
  resolve: (decision: ApprovalResolution) => void;
  acknowledged: Promise<void>;
  acknowledge: () => void;
}

interface ActiveChatStreamingRun extends ActiveChatStreamingRunFixture {
  approvalGate?: ApprovalGate;
  primaryListener: ChatStreamingListener;
  followers: Set<ChatStreamingListener>;
}

export class MockChatStreamingService implements ChatStreamingService, ChatToolApprovalService {
  private readonly activeRuns = new Map<string, ActiveChatStreamingRun>();
  private generation = 0;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageStore: ChatMessageStore = new MockChatMessageStore(),
    private readonly modelCatalog: ProviderModelCatalogSource = new MockProviderModelStore(runtime),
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
    this.validateModel(workspacePath, conversationId, input.modelId);
    const startIntent = resolveStartIntent(input);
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
      startIntent,
      now,
      this.messageStore.nextSequence(workspacePath, conversationId),
    ));
    return this.beginRun(message, trigger.content, onUpdate, 'started');
  }

  async getScopeState(input: ChatToolScopeInput): Promise<ChatToolScopeState> {
    await this.prepare('chatToolApproval.getScopeState', 10);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const active = [...this.activeRuns.values()].find((run) =>
      run.workspacePath === workspacePath && run.conversationId === conversationId
    );
    const message = active
      ? this.messageStore.getMessage(workspacePath, conversationId, active.assistantMessageId)
      : null;
    return { workspacePath, conversationId, message };
  }

  async decideToolCall(input: ChatToolDecisionInput): Promise<ChatToolDecisionResult> {
    await this.prepare('chatToolApproval.decide', 15);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const assistantMessageId = requireText(input.assistantMessageId, 'assistant message ID');
    const runId = requireText(input.runId, 'assistant run ID');
    const callId = requireText(input.callId, 'tool call ID');
    if (!Number.isInteger(input.attempt) || input.attempt < 1) {
      throw new AppError('VALIDATION_ERROR', 'Assistant attempt must be a positive integer');
    }
    if (input.decision !== 'approve' && input.decision !== 'reject') {
      throw new AppError('VALIDATION_ERROR', 'Tool decision is invalid');
    }
    const active = this.activeRuns.get(assistantMessageId);
    const gate = active?.approvalGate;
    if (
      !active ||
      active.workspacePath !== workspacePath ||
      active.conversationId !== conversationId ||
      !gate ||
      gate.callId !== callId ||
      gate.runId !== runId ||
      gate.attempt !== input.attempt
    ) {
      throw new AppError('NOT_FOUND', 'Pending tool approval not found');
    }
    if (gate.settled) {
      throw new AppError('VALIDATION_ERROR', 'Tool approval is already decided');
    }
    gate.settled = true;
    gate.resolve(input.decision);
    await gate.acknowledged;
    const message = this.messageStore.getMessage(workspacePath, conversationId, assistantMessageId);
    if (!message?.assistant) throw new AppError('NOT_FOUND', 'Assistant response not found after tool decision');
    return { workspacePath, conversationId, message };
  }

  async followScope(
    input: ChatToolFollowInput,
    onUpdate: ChatStreamingListener,
  ): Promise<ChatStreamingResult | null> {
    await this.prepare('chatToolApproval.followScope', 5);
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
      const message = this.messageStore.getMessage(workspacePath, conversationId, assistantMessageId);
      if (message?.assistant && isTerminalChatAssistantStatus(message.assistant.status)) {
        return createChatStreamingResultFixture(message);
      }
      return null;
    }
    active.followers.add(onUpdate);
    try {
      const result = await active.completion;
      return createChatStreamingResultFixture(result.message);
    } finally {
      active.followers.delete(onUpdate);
    }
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
    if (active.approvalGate && !active.approvalGate.settled) {
      active.approvalGate.settled = true;
      active.approvalGate.resolve('cancel');
    }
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
      createRetryChatAssistantMessageFixture(current, this.runtime.nextId('assistant-run'), this.runtime.isoNow()),
    );
    return this.beginRun(retryMessage, trigger.content, onUpdate, 'retryStarted');
  }

  reset(): void {
    this.generation += 1;
    for (const active of this.activeRuns.values()) {
      if (active.approvalGate && !active.approvalGate.settled) {
        active.approvalGate.settled = true;
        active.approvalGate.resolve('cancel');
      }
      active.approvalGate?.acknowledge();
    }
    this.activeRuns.clear();
    this.messageStore.reset();
  }

  private beginRun(
    message: ChatMessage,
    triggerContent: string,
    onUpdate: ChatStreamingListener,
    startKind: 'started' | 'retryStarted',
  ): Promise<ChatStreamingResult> {
    const active: ActiveChatStreamingRun = {
      ...createActiveChatStreamingRunFixture(message, ++this.generation),
      primaryListener: onUpdate,
      followers: new Set(),
    };
    const plan = createChatStreamingPlanFixture(triggerContent, requireAssistant(message).attempt);
    const completion = this.executeRun(active, message, plan, startKind);
    active.completion = completion;
    this.activeRuns.set(message.id, active);
    return completion;
  }

  private async executeRun(
    active: ActiveChatStreamingRun,
    initialMessage: ChatMessage,
    plan: ChatStreamingPlanFixture,
    startKind: 'started' | 'retryStarted',
  ): Promise<ChatStreamingResult> {
    let current = initialMessage;
    this.emit(active, startKind, current);
    try {
      const prelude = await this.executeEvents(active, current, plan.events);
      current = prelude.message;
      if (prelude.terminal) return prelude.terminal;
      if (plan.toolPlan) {
        const toolResult = await this.executeToolPlan(active, current, plan.toolPlan);
        current = toolResult.message;
        if (toolResult.terminal) return toolResult.terminal;
      }
      current = this.messageStore.replaceAssistantMessage(createFailedChatAssistantMessageFixture(
        current,
        'Mock assistant response ended without a terminal event',
        this.runtime.isoNow(),
      ));
      this.emit(active, 'failed', current);
      return createChatStreamingResultFixture(current);
    } catch (cause) {
      this.acknowledgeGate(active);
      current = this.messageStore.getMessage(
        active.workspacePath,
        active.conversationId,
        active.assistantMessageId,
      ) ?? current;
      current = this.messageStore.replaceAssistantMessage(
        createFailedChatAssistantMessageFixture(current, String(cause), this.runtime.isoNow()),
      );
      this.runtime.logEvent('chatStreaming.failed');
      this.emit(active, 'failed', current);
      return createChatStreamingResultFixture(current);
    } finally {
      this.acknowledgeGate(active);
      const registered = this.activeRuns.get(active.assistantMessageId);
      if (registered?.generation === active.generation) this.activeRuns.delete(active.assistantMessageId);
    }
  }

  private async executeToolPlan(
    active: ActiveChatStreamingRun,
    initialMessage: ChatMessage,
    plan: ChatStreamingToolPlanFixture,
  ): Promise<ChatStreamingRunStepFixture> {
    let current = initialMessage;
    await this.runtime.delay(plan.requestDelayMs);
    const cancellation = this.cancellationResult(active, current);
    if (cancellation) return cancellation;
    this.runtime.logEvent('chatStreaming.toolRequested');
    this.runtime.maybeThrow('chatStreaming.toolRequested');
    current = this.messageStore.replaceAssistantMessage(createRequestedChatToolMessageFixture(
      current,
      this.runtime.nextId('tool-call'),
      plan,
      this.runtime.isoNow(),
    ));
    this.emit(active, 'toolRequested', current);

    const call = current.assistant!.toolCalls!.at(-1)!;
    const gate = createApprovalGate(call.id, call.runId, call.attempt);
    active.approvalGate = gate;
    const decision = await gate.promise;
    if (!this.isRegistered(active)) {
      gate.acknowledge();
      return createChatStreamingRunStepFixture(current, createChatStreamingResultFixture(current));
    }
    if (decision === 'cancel' || active.stopRequested) {
      const stopped = this.stopCurrent(active, current);
      gate.acknowledge();
      active.approvalGate = undefined;
      return stopped;
    }

    const decisionKind: ChatStreamingUpdateKind = decision === 'approve' ? 'toolApproved' : 'toolRejected';
    this.runtime.logEvent(`chatStreaming.${decisionKind}`);
    this.runtime.maybeThrow(`chatStreaming.${decisionKind}`);
    current = this.messageStore.replaceAssistantMessage(createDecidedChatToolMessageFixture(
      current,
      decision,
      plan,
      this.runtime.isoNow(),
    ));
    this.emit(active, decisionKind, current);
    gate.acknowledge();
    active.approvalGate = undefined;

    if (decision === 'reject') {
      return this.executeEvents(active, current, plan.rejected.events);
    }

    await this.runtime.delay(plan.approved.startDelayMs);
    const beforeStartCancellation = this.cancellationResult(active, current);
    if (beforeStartCancellation) return beforeStartCancellation;
    this.runtime.logEvent('chatStreaming.toolStarted');
    this.runtime.maybeThrow('chatStreaming.toolStarted');
    current = this.messageStore.replaceAssistantMessage(
      createRunningChatToolMessageFixture(current, this.runtime.isoNow()),
    );
    this.emit(active, 'toolStarted', current);

    await this.runtime.delay(plan.approved.resultDelayMs);
    const beforeResultCancellation = this.cancellationResult(active, current);
    if (beforeResultCancellation) return beforeResultCancellation;
    const resultKind: ChatStreamingUpdateKind = plan.approved.result.kind === 'success'
      ? 'toolSucceeded'
      : 'toolFailed';
    this.runtime.logEvent(`chatStreaming.${resultKind}`);
    this.runtime.maybeThrow(`chatStreaming.${resultKind}`);
    current = this.messageStore.replaceAssistantMessage(
      createFinishedChatToolMessageFixture(current, plan, this.runtime.isoNow()),
    );
    this.emit(active, resultKind, current);
    return this.executeEvents(active, current, plan.approved.events);
  }

  private async executeEvents(
    active: ActiveChatStreamingRun,
    initialMessage: ChatMessage,
    events: readonly ChatStreamingFixtureEvent[],
  ): Promise<ChatStreamingRunStepFixture> {
    let current = initialMessage;
    for (const event of events) {
      await this.runtime.delay(event.delayMs);
      const cancellation = this.cancellationResult(active, current);
      if (cancellation) return cancellation;
      this.runtime.logEvent(`chatStreaming.${event.kind}`);
      this.runtime.maybeThrow(`chatStreaming.${event.kind}`);
      current = this.messageStore.replaceAssistantMessage(
        applyChatStreamingEventFixture(current, event, this.runtime.isoNow()),
      );
      this.emit(active, event.kind, current);
      if (event.kind === 'completed' || event.kind === 'failed') {
        return createChatStreamingRunStepFixture(current, createChatStreamingResultFixture(current));
      }
    }
    return createChatStreamingRunStepFixture(current, null);
  }

  private cancellationResult(
    active: ActiveChatStreamingRun,
    current: ChatMessage,
  ): ChatStreamingRunStepFixture | null {
    if (!this.isRegistered(active)) {
      return createChatStreamingRunStepFixture(current, createChatStreamingResultFixture(current));
    }
    return active.stopRequested ? this.stopCurrent(active, current) : null;
  }

  private stopCurrent(
    active: ActiveChatStreamingRun,
    current: ChatMessage,
  ): ChatStreamingRunStepFixture {
    const hadActiveTool = current.assistant?.toolCalls?.some((call) =>
      call.status === 'awaitingApproval' || call.status === 'approved' || call.status === 'running'
    ) ?? false;
    const stopped = this.messageStore.replaceAssistantMessage(
      createStoppedChatAssistantMessageFixture(current, this.runtime.isoNow()),
    );
    this.runtime.logEvent('chatStreaming.stopped');
    this.emit(active, hadActiveTool ? 'toolCancelled' : 'stopped', stopped);
    this.acknowledgeGate(active);
    return createChatStreamingRunStepFixture(stopped, createChatStreamingResultFixture(stopped));
  }

  private acknowledgeGate(active: ActiveChatStreamingRun): void {
    active.approvalGate?.acknowledge();
    active.approvalGate = undefined;
  }

  private isRegistered(active: ActiveChatStreamingRun): boolean {
    return this.activeRuns.get(active.assistantMessageId)?.generation === active.generation;
  }

  private emit(active: ActiveChatStreamingRun, kind: ChatStreamingUpdateKind, message: ChatMessage): void {
    active.primaryListener(createChatStreamingUpdateFixture(kind, message));
    for (const listener of active.followers) listener(createChatStreamingUpdateFixture(kind, message));
  }

  private requireTrigger(workspacePath: string, conversationId: string, triggerMessageId: string): ChatMessage {
    const trigger = this.messageStore.getMessage(workspacePath, conversationId, triggerMessageId);
    if (!trigger || trigger.role !== 'user') throw new AppError('NOT_FOUND', 'Trigger user message not found');
    return trigger;
  }

  private validateModel(
    workspacePath: string,
    conversationId: string,
    modelId: string,
  ): void {
    const configuration = createChatComposerConfigurationFixture(
      workspacePath,
      conversationId,
      this.modelCatalog.getComposerCatalog(),
    );
    if (!configuration.models.some((model) => model.id === modelId)) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response model is not available');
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

/**
 * Mirrors the backend precedence in `chat_streaming_start`: an Auto Work
 * `taskConstraint` is authoritative, a supplied legacy `modeId` is only parsed
 * when no constraint was sent, and an omitted intent falls back to Auto + Auto.
 * A legacy mode outside the strict catalog is rejected before any mutation.
 */
function resolveStartIntent(input: StartChatResponseInput): TaskConstraint | ChatComposerModeId {
  if (input.taskConstraint !== undefined) return { ...input.taskConstraint };
  const legacyModeId = input.modeId?.trim();
  if (legacyModeId) {
    if (!(LEGACY_COMPOSER_MODE_IDS as readonly string[]).includes(legacyModeId)) {
      throw new AppError('VALIDATION_ERROR', 'Assistant response mode is not available');
    }
    return legacyModeId as ChatComposerModeId;
  }
  return { ...DEFAULT_AUTO_WORK_TASK_CONSTRAINT };
}

function createApprovalGate(callId: string, runId: string, attempt: number): ApprovalGate {
  let resolve!: (decision: ApprovalResolution) => void;
  let acknowledge!: () => void;
  return {
    callId,
    runId,
    attempt,
    settled: false,
    promise: new Promise<ApprovalResolution>((resolver) => { resolve = resolver; }),
    resolve: (decision) => resolve(decision),
    acknowledged: new Promise<void>((resolver) => { acknowledge = resolver; }),
    acknowledge: () => acknowledge(),
  };
}

function requireAssistant(message: ChatMessage) {
  if (!message.assistant || message.role !== 'assistant') {
    throw new AppError('VALIDATION_ERROR', 'Assistant response metadata is required');
  }
  return message.assistant;
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new AppError('VALIDATION_ERROR', `${field} is required`);
  return normalized;
}
