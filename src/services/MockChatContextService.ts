import type { ChatContextService } from '../contracts/ChatContextService';
import type { ChatTurnQueueSnapshotSource } from '../contracts/ChatTurnQueueService';
import type { ChatComposerScopeInput } from '../domain/chatComposer';
import { chatComposerScopeInput, chatComposerScopeKey } from '../domain/chatComposer';
import {
  cloneChatContextCheckpoint,
  cloneChatContextCompactionResult,
  cloneChatContextScopeState,
  deriveChatContextStatus,
  type ChatContextCheckpoint,
  type ChatContextCompactionInput,
  type ChatContextCompactionListener,
  type ChatContextCompactionResult,
  type ChatContextScopeState,
  type ChatContextSourceSnapshot,
} from '../domain/chatContext';
import { isActiveChatAssistantStatus } from '../domain/chatStreaming';
import type { ChatMessage } from '../domain/chatTranscript';
import type { ChatMessageSource } from '../mocks/chatMessageStore';
import {
  CHAT_CONTEXT_COMPACTION_DELAY_MS,
  chatContextMessageTokensFixture,
  createChatContextBudgetFixture,
  createChatContextCanonicalScopeFixture,
  createChatContextCheckpointContentFixture,
  createChatContextProfileFixture,
  createChatContextScopeStateFixture,
  createChatContextSourceFixture,
  type ChatContextCanonicalScopeFixture,
} from '../mocks/fixtures/chatContextFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockChatContextService implements ChatContextService {
  private readonly scopes = new Map<string, ChatContextCanonicalScopeFixture>();
  private readonly flights = new Map<string, Promise<ChatContextCompactionResult>>();
  private resetEpoch = 0;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly messageSource: ChatMessageSource,
    private readonly queueSource: ChatTurnQueueSnapshotSource,
  ) {}

  async getScopeState(input: ChatComposerScopeInput): Promise<ChatContextScopeState> {
    const scope = validateScope(input);
    await this.prepare('chatContext.getScopeState', 15);
    return cloneChatContextScopeState(this.project(scope));
  }

  async compact(
    input: ChatContextCompactionInput,
    onUpdate: ChatContextCompactionListener,
  ): Promise<ChatContextCompactionResult> {
    const scope = validateScope(input);
    if (input.trigger !== 'manual' && input.trigger !== 'automatic') {
      throw new AppError('VALIDATION_ERROR', 'Chat context compaction trigger is invalid');
    }
    const key = chatComposerScopeKey(scope.workspacePath, scope.conversationId);
    if (this.flights.has(key)) {
      throw new AppError('VALIDATION_ERROR', 'Chat context compaction is already active in this scope');
    }
    const current = this.project(scope);
    if (input.trigger === 'automatic' && !current.automaticCompactionPending) {
      throw new AppError('VALIDATION_ERROR', 'Automatic Chat context compaction is not pending');
    }
    this.assertIdle(scope);
    const epoch = this.resetEpoch;
    const flight = this.executeCompaction({ ...scope, trigger: input.trigger }, current, onUpdate, epoch);
    this.flights.set(key, flight);
    try {
      return cloneChatContextCompactionResult(await flight);
    } finally {
      if (this.flights.get(key) === flight) this.flights.delete(key);
    }
  }

  async followScope(input: ChatComposerScopeInput): Promise<ChatContextCompactionResult | null> {
    const scope = validateScope(input);
    const key = chatComposerScopeKey(scope.workspacePath, scope.conversationId);
    const flight = this.flights.get(key);
    await this.prepare('chatContext.followScope', 5);
    if (flight) return cloneChatContextCompactionResult(await flight);
    const state = this.project(scope);
    const checkpoint = state.activeCheckpoint;
    return checkpoint && checkpoint.status !== 'compacting'
      ? cloneChatContextCompactionResult({ ...scope, state, checkpoint })
      : null;
  }

  reset(): void {
    this.resetEpoch += 1;
    this.scopes.clear();
    this.flights.clear();
  }

  private async executeCompaction(
    input: ChatContextCompactionInput,
    before: ChatContextScopeState,
    onUpdate: ChatContextCompactionListener,
    epoch: number,
  ): Promise<ChatContextCompactionResult> {
    const mutable = this.scope(input.workspacePath, input.conversationId);
    const boundary = latestSequence(this.messages(input));
    const checkpoint: ChatContextCheckpoint = {
      id: this.runtime.nextId('context-checkpoint'),
      generation: mutable.generation + 1,
      trigger: input.trigger,
      status: 'compacting',
      compactedThroughSequence: boundary,
      beforeTokens: before.budget.usedTokens,
      afterTokens: null,
      summary: '',
      retainedFacts: [],
      sources: before.sources.map((source) => ({ ...source })),
      startedAt: this.runtime.isoNow(),
      endedAt: null,
      error: null,
    };
    const pendingBefore = mutable.automaticCompactionPending;
    mutable.activeCheckpoint = cloneChatContextCheckpoint(checkpoint);
    this.runtime.logEvent('chatContext.compact.started');
    const startedState = this.project(input);
    onUpdate({ kind: 'started', state: cloneChatContextScopeState(startedState), checkpoint: cloneChatContextCheckpoint(checkpoint) });

    try {
      await this.runtime.delay(CHAT_CONTEXT_COMPACTION_DELAY_MS);
      if (epoch !== this.resetEpoch) {
        throw new AppError('VALIDATION_ERROR', 'Chat context compaction was reset');
      }
      this.runtime.maybeThrow('chatContext.compact');
      const profile = createChatContextProfileFixture(input.workspacePath, input.conversationId);
      const sources = createChatContextSourceFixture(profile, 0, true);
      const budget = createChatContextBudgetFixture(
        profile,
        sources,
        this.projectedQueuedTokens(input),
      );
      const content = createChatContextCheckpointContentFixture(boundary);
      const completed: ChatContextCheckpoint = {
        ...checkpoint,
        status: 'completed',
        afterTokens: budget.usedTokens,
        summary: content.summary,
        retainedFacts: [...content.retainedFacts],
        sources: sources.map((source) => ({ ...source })),
        endedAt: this.runtime.isoNow(),
      };
      mutable.generation = completed.generation;
      mutable.automaticCompactionPending = false;
      mutable.activeCheckpoint = cloneChatContextCheckpoint(completed);
      mutable.checkpoints.push(cloneChatContextCheckpoint(completed));
      this.runtime.logEvent('chatContext.compact.completed');
      const state = this.project(input);
      const result = { ...chatComposerScopeInput(input.workspacePath, input.conversationId), state, checkpoint: completed };
      onUpdate({ kind: 'completed', state: cloneChatContextScopeState(state), checkpoint: cloneChatContextCheckpoint(completed) });
      return cloneChatContextCompactionResult(result);
    } catch (cause) {
      if (epoch !== this.resetEpoch) throw cause;
      const failed: ChatContextCheckpoint = {
        ...checkpoint,
        status: 'failed',
        endedAt: this.runtime.isoNow(),
        error: cause instanceof Error ? cause.message : String(cause),
      };
      mutable.automaticCompactionPending = pendingBefore;
      mutable.activeCheckpoint = cloneChatContextCheckpoint(failed);
      mutable.checkpoints.push(cloneChatContextCheckpoint(failed));
      this.runtime.logEvent('chatContext.compact.failed');
      const state = this.project(input);
      const result = { ...chatComposerScopeInput(input.workspacePath, input.conversationId), state, checkpoint: failed };
      onUpdate({ kind: 'failed', state: cloneChatContextScopeState(state), checkpoint: cloneChatContextCheckpoint(failed) });
      return cloneChatContextCompactionResult(result);
    }
  }

  private project(input: ChatComposerScopeInput): ChatContextScopeState {
    const mutable = this.scope(input.workspacePath, input.conversationId);
    const completed = [...mutable.checkpoints].reverse().find((checkpoint) => checkpoint.status === 'completed') ?? null;
    const messages = this.messages(input);
    const historyTokens = messages
      .filter((message) => message.sequence > (completed?.compactedThroughSequence ?? 0))
      .reduce((total, message) => total + chatContextMessageTokensFixture(
        message,
        message.role === 'assistant' && message.assistant
          ? this.triggerContent(message, messages)
          : null,
      ), 0);
    const profile = createChatContextProfileFixture(input.workspacePath, input.conversationId);
    const sources = createChatContextSourceFixture(profile, historyTokens, completed !== null);
    const budget = createChatContextBudgetFixture(
      profile,
      sources,
      this.projectedQueuedTokens(input),
    );
    const boundary = completed?.compactedThroughSequence ?? 0;
    if (
      !mutable.automaticCompactionPending &&
      deriveChatContextStatus(budget) === 'critical' &&
      messages.some((message) => message.sequence > boundary && isNonStopTerminal(message))
    ) {
      mutable.automaticCompactionPending = true;
    }
    const status = mutable.activeCheckpoint?.status === 'compacting'
      ? 'compacting'
      : mutable.activeCheckpoint?.status === 'failed'
        ? 'failed'
        : deriveChatContextStatus(budget);
    return cloneChatContextScopeState(createChatContextScopeStateFixture(
      mutable,
      status,
      budget,
      sources,
    ));
  }

  private assertIdle(input: ChatComposerScopeInput): void {
    if (this.messages(input).some((message) => message.assistant && isActiveChatAssistantStatus(message.assistant.status))) {
      throw new AppError('VALIDATION_ERROR', 'Chat context compaction requires an idle assistant scope');
    }
    if (this.queueSource.getSnapshot(input).items.some((item) => item.status === 'sending')) {
      throw new AppError('VALIDATION_ERROR', 'Chat context compaction cannot start while a queued turn is sending');
    }
  }

  private projectedQueuedTokens(input: ChatComposerScopeInput): number {
    return this.queueSource.getSnapshot(input).items.reduce((total, item) => total + item.estimatedTokens, 0);
  }

  private messages(input: ChatComposerScopeInput): ChatMessage[] {
    return this.messageSource.listMessages().filter((message) => (
      message.workspacePath === input.workspacePath && message.conversationId === input.conversationId
    ));
  }

  private triggerContent(message: ChatMessage, messages: readonly ChatMessage[]): string | null {
    const triggerId = message.assistant?.triggerMessageId;
    return triggerId ? messages.find((candidate) => candidate.id === triggerId)?.content ?? null : null;
  }

  private scope(workspacePath: string, conversationId: string): ChatContextCanonicalScopeFixture {
    const key = chatComposerScopeKey(workspacePath, conversationId);
    let state = this.scopes.get(key);
    if (!state) {
      state = createChatContextCanonicalScopeFixture(workspacePath, conversationId);
      this.scopes.set(key, state);
    }
    return state;
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}

function validateScope(input: ChatComposerScopeInput): ChatComposerScopeInput {
  const workspacePath = input.workspacePath.trim();
  const conversationId = input.conversationId.trim();
  if (!workspacePath || !conversationId) {
    throw new AppError('VALIDATION_ERROR', 'Chat context scope is required');
  }
  return chatComposerScopeInput(workspacePath, conversationId);
}

function latestSequence(messages: readonly ChatMessage[]): number {
  return messages.reduce((highest, message) => Math.max(highest, message.sequence), 0);
}

function isNonStopTerminal(message: ChatMessage): boolean {
  const status = message.assistant?.status;
  return status === 'completed' || status === 'failed';
}
