import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatContextCompactionInput } from '../domain/chatContext';
import { chatComposerScopeInput, sendChatMessageInput } from '../domain/chatComposer';
import { createChatAssistantMessageFixture } from '../mocks/fixtures/chatStreamingFixtures';
import { createChatComposerConfigurationFixture, createComposerUserMessageFixture } from '../mocks/fixtures/chatComposerFixtures';
import { CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } from '../mocks/fixtures/chatContextFixtures';
import { MockChatMessageStore } from '../mocks/chatMessageStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockChatTurnQueueService } from './MockChatTurnQueueService';
import { MockChatContextService } from './MockChatContextService';

const scope = chatComposerScopeInput('/mock/workspace', 'conversation-architecture');

describe('MockChatContextService', () => {
  let runtime: ScenarioRuntime;
  let messages: MockChatMessageStore;
  let queue: MockChatTurnQueueService;
  let service: MockChatContextService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    messages = new MockChatMessageStore();
    queue = new MockChatTurnQueueService(runtime);
    service = new MockChatContextService(runtime, messages, queue);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('projects deterministic arithmetic, ordered source injection and detached snapshots', async () => {
    const pending = service.getScopeState(scope);
    await vi.advanceTimersByTimeAsync(15);
    const state = await pending;
    expect(state).toMatchObject({
      generation: 1,
      status: 'healthy',
      automaticCompactionPending: false,
      budget: { maxTokens: 8_192, usedTokens: 4_620, remainingTokens: 2_548, reservedTokens: 1_024 },
    });
    expect(state.sources.map((source) => [source.kind, source.injectionStatus, source.tokens])).toEqual([
      ['system', 'included', 720],
      ['history', 'included', 3_360],
      ['checkpoint', 'excluded', 0],
      ['attachments', 'included', 180],
      ['memory', 'included', 360],
      ['skills', 'deferred', 0],
    ]);
    state.sources[0].tokens = 0;
    const again = service.getScopeState(scope);
    await vi.advanceTimersByTimeAsync(15);
    expect((await again).sources[0].tokens).toBe(720);
  });

  it('keeps queued estimates projected-only and marks the exact terminal fixture critical', async () => {
    appendExactTerminal(messages);
    const configuration = createChatComposerConfigurationFixture(scope.workspacePath, scope.conversationId);
    const enqueue = queue.enqueue(sendChatMessageInput(
      scope.workspacePath,
      scope.conversationId,
      CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE,
      configuration.defaultContext,
    ));
    await vi.advanceTimersByTimeAsync(25);
    const queued = await enqueue;

    const pending = service.getScopeState(scope);
    await vi.advanceTimersByTimeAsync(15);
    const state = await pending;
    expect(state.status).toBe('critical');
    expect(state.automaticCompactionPending).toBe(true);
    expect(state.budget.usedTokens).toBe(6_580);
    expect(state.budget.projectedQueuedTokens).toBe(960);
    expect(queued.item.estimatedTokens).toBe(960);
    expect(messages.listMessages().filter((message) => message.conversationId === scope.conversationId)).toHaveLength(14);
  });

  it('atomically completes automatic compaction without changing canonical history or queue', async () => {
    appendExactTerminal(messages);
    const beforeMessages = messages.listMessages();
    const updates: string[] = [];
    const compacting = service.compact(
      chatContextCompactionInput(scope.workspacePath, scope.conversationId, 'automatic'),
      (update) => updates.push(update.kind),
    );
    await vi.advanceTimersByTimeAsync(180);
    const result = await compacting;
    expect(updates).toEqual(['started', 'completed']);
    expect(result.state).toMatchObject({
      generation: 2,
      status: 'healthy',
      automaticCompactionPending: false,
      budget: { usedTokens: 2_020 },
    });
    expect(result.checkpoint).toMatchObject({
      generation: 2,
      trigger: 'automatic',
      status: 'completed',
      compactedThroughSequence: 14,
      beforeTokens: 6_580,
      afterTokens: 2_020,
    });
    expect(result.checkpoint.retainedFacts).toHaveLength(3);
    expect(messages.listMessages()).toEqual(beforeMessages);
    result.checkpoint.retainedFacts[0] = 'mutated';
    const reloaded = service.getScopeState(scope);
    await vi.advanceTimersByTimeAsync(15);
    expect((await reloaded).activeCheckpoint?.retainedFacts[0]).not.toBe('mutated');
  });

  it('publishes a failed checkpoint, preserves generation and retries the pending automatic compaction', async () => {
    appendExactTerminal(messages);
    runtime.injectError('chatContext.compact', new Error('Mock context compaction failed'));
    const failedPending = service.compact(
      chatContextCompactionInput(scope.workspacePath, scope.conversationId, 'automatic'),
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(180);
    const failed = await failedPending;
    expect(failed.state).toMatchObject({ generation: 1, status: 'failed', automaticCompactionPending: true });
    expect(failed.checkpoint).toMatchObject({ status: 'failed', afterTokens: null, error: 'Mock context compaction failed' });
    expect(failed.state.budget.usedTokens).toBe(6_580);

    runtime.clearError('chatContext.compact');
    const retryPending = service.compact(
      chatContextCompactionInput(scope.workspacePath, scope.conversationId, 'automatic'),
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(180);
    const retried = await retryPending;
    expect(retried.state.generation).toBe(2);
    expect(retried.state.checkpoints.map((checkpoint) => checkpoint.status)).toEqual(['failed', 'completed']);
    expect(retried.checkpoint.id).not.toBe(failed.checkpoint.id);
  });

  it('rejects active scopes and duplicate flights, follows canonical completion and resets owned state', async () => {
    const pendingAssistant = appendPendingAssistant(messages);
    await expect(service.compact(
      chatContextCompactionInput(scope.workspacePath, scope.conversationId, 'manual'),
      () => undefined,
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    messages.replaceAssistantMessage({
      ...pendingAssistant,
      content: 'done',
      assistant: {
        ...pendingAssistant.assistant!,
        status: 'completed',
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, elapsedMs: 20 },
        endedAt: pendingAssistant.createdAt,
      },
    });

    const first = service.compact(
      chatContextCompactionInput(scope.workspacePath, scope.conversationId, 'manual'),
      () => undefined,
    );
    await expect(service.compact(
      chatContextCompactionInput(scope.workspacePath, scope.conversationId, 'manual'),
      () => undefined,
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const followed = service.followScope(scope);
    await vi.advanceTimersByTimeAsync(180);
    expect((await first).checkpoint.status).toBe('completed');
    expect((await followed)?.checkpoint.status).toBe('completed');

    service.reset();
    const resetState = service.getScopeState(scope);
    await vi.advanceTimersByTimeAsync(15);
    expect(await resetState).toMatchObject({ generation: 1, checkpoints: [] });
  });
});

function appendExactTerminal(messages: MockChatMessageStore): void {
  const user = messages.append(createComposerUserMessageFixture(
    'context-user-13',
    scope.workspacePath,
    scope.conversationId,
    CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE,
    '2026-07-19T00:00:00.000Z',
    messages.nextSequence(scope.workspacePath, scope.conversationId),
  ));
  const assistant = messages.append(createChatAssistantMessageFixture(
    'context-assistant-14',
    'context-run-1',
    scope.workspacePath,
    scope.conversationId,
    user.id,
    'claude-sonnet',
    'agent',
    '2026-07-19T00:00:01.000Z',
    messages.nextSequence(scope.workspacePath, scope.conversationId),
  ));
  messages.replaceAssistantMessage({
    ...assistant,
    content: 'Context compaction fixture completed.',
    assistant: {
      ...assistant.assistant!,
      status: 'completed',
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, elapsedMs: 200 },
      updatedAt: '2026-07-19T00:00:02.000Z',
      endedAt: '2026-07-19T00:00:02.000Z',
    },
  });
}

function appendPendingAssistant(messages: MockChatMessageStore) {
  const user = messages.append(createComposerUserMessageFixture(
    'manual-user-13',
    scope.workspacePath,
    scope.conversationId,
    'manual compact',
    '2026-07-19T00:00:00.000Z',
    messages.nextSequence(scope.workspacePath, scope.conversationId),
  ));
  return messages.append(createChatAssistantMessageFixture(
    'manual-assistant-14',
    'manual-run-1',
    scope.workspacePath,
    scope.conversationId,
    user.id,
    'claude-sonnet',
    'agent',
    '2026-07-19T00:00:01.000Z',
    messages.nextSequence(scope.workspacePath, scope.conversationId),
  ));
}
