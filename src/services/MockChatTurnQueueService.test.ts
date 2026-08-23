import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatComposerScopeInput, sendChatMessageInput } from '../domain/chatComposer';
import { chatTurnQueueActionInput, chatTurnQueueBlockInput } from '../domain/chatTurnQueue';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockChatTurnQueueService } from './MockChatTurnQueueService';

const scope = chatComposerScopeInput('/mock/workspace', 'conversation-architecture');
const context = {
  workingDirectory: '/mock/workspace',
  modelId: 'gpt-5-codex',
  modeId: 'agent' as const,
  attachments: [],
};

describe('MockChatTurnQueueService', () => {
  let runtime: ScenarioRuntime;
  let modelStore: MockProviderModelStore;
  let service: MockChatTurnQueueService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    modelStore = new MockProviderModelStore(runtime);
    service = new MockChatTurnQueueService(runtime, modelStore);
  });

  afterEach(() => vi.useRealTimers());

  async function enqueue(content: string) {
    const pending = service.enqueue(sendChatMessageInput(scope.workspacePath, scope.conversationId, content, context));
    await vi.advanceTimersByTimeAsync(25);
    return pending;
  }

  it('canonicalizes detached FIFO snapshots and removes only idle items', async () => {
    const first = await enqueue('  first  ');
    const second = await enqueue('second');
    expect(second.snapshot.items.map((item) => [item.content, item.position, item.estimatedTokens])).toEqual([
      ['first', 1, 260],
      ['second', 2, 260],
    ]);
    first.item.context.modelId = 'changed';
    const listed = service.list(scope);
    await vi.advanceTimersByTimeAsync(15);
    expect((await listed).items[0].context.modelId).toBe('gpt-5-codex');

    const removed = service.remove(chatTurnQueueActionInput(scope.workspacePath, scope.conversationId, second.item.id));
    await vi.advanceTimersByTimeAsync(15);
    expect((await removed).items.map((item) => item.id)).toEqual([first.item.id]);
  });

  it('claims one head, blocks failures, and resumes the same FIFO item', async () => {
    const first = await enqueue('first');
    await enqueue('second');
    const claim = service.claimNext(scope);
    await vi.advanceTimersByTimeAsync(5);
    expect((await claim).item).toMatchObject({ id: first.item.id, status: 'sending', position: 1 });

    const duplicate = service.claimNext(scope);
    const duplicateRejection = expect(duplicate).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(5);
    await duplicateRejection;

    const blocked = service.block(chatTurnQueueBlockInput(
      scope.workspacePath,
      scope.conversationId,
      first.item.id,
      'send failed',
    ));
    await vi.advanceTimersByTimeAsync(5);
    const blockedSnapshot = await blocked;
    expect(blockedSnapshot.paused).toBe(true);
    expect(blockedSnapshot.items[0]).toMatchObject({ id: first.item.id, status: 'blocked', error: 'send failed' });

    const resumed = service.resume(scope);
    await vi.advanceTimersByTimeAsync(10);
    const resumedSnapshot = await resumed;
    expect(resumedSnapshot.paused).toBe(false);
    expect(resumedSnapshot.items[0]).toMatchObject({ id: first.item.id, status: 'queued', error: null });
  });

  it('completes only the sending head and isolates scopes/reset', async () => {
    const first = await enqueue('first');
    const claim = service.claimNext(scope);
    await vi.advanceTimersByTimeAsync(5);
    await claim;
    const complete = service.complete(chatTurnQueueActionInput(scope.workspacePath, scope.conversationId, first.item.id));
    await vi.advanceTimersByTimeAsync(5);
    expect((await complete).items).toEqual([]);

    const other = service.list(chatComposerScopeInput('/mock/workspace', 'conversation-untracked-file'));
    await vi.advanceTimersByTimeAsync(15);
    expect((await other).items).toEqual([]);
    service.reset();
    const reset = service.list(scope);
    await vi.advanceTimersByTimeAsync(15);
    expect(await reset).toMatchObject({ paused: false, items: [] });
    expect(runtime.getEvents()).toContain('chatTurnQueue.complete');
  });

  it('rejects invalid enqueue/action input without mutation', async () => {
    const invalid = service.enqueue(sendChatMessageInput(scope.workspacePath, scope.conversationId, ' ', context));
    const invalidRejection = expect(invalid).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(25);
    await invalidRejection;
    const missing = service.remove(chatTurnQueueActionInput(scope.workspacePath, scope.conversationId, 'missing'));
    const missingRejection = expect(missing).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await vi.advanceTimersByTimeAsync(15);
    await missingRejection;
  });

  it('rejects queued turns whose Model is disabled in the shared catalog', async () => {
    const gptModel = modelStore.read().providers
      .find((provider) => provider.id === 'openai')
      ?.models.find((model) => model.id === 'gpt-5-codex');
    modelStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'openai',
      model: { ...gptModel!, enabled: false },
    });

    const pending = expect(service.enqueue(sendChatMessageInput(
      scope.workspacePath,
      scope.conversationId,
      'Use unavailable model',
      context,
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(25);
    await pending;
    expect(service.getSnapshot(scope).items).toEqual([]);
  });
});
