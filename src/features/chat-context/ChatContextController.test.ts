import { describe, expect, it, vi } from 'vitest';
import type { ChatContextService } from '../../contracts/ChatContextService';
import { chatComposerScopeInput } from '../../domain/chatComposer';
import {
  CHAT_CONTEXT_SOURCE_ORDER,
  createChatContextBudget,
  type ChatContextCheckpoint,
  type ChatContextCompactionResult,
  type ChatContextScopeState,
} from '../../domain/chatContext';
import { ChatContextController } from './ChatContextController';

const scope = chatComposerScopeInput('/mock/workspace', 'conversation-1');

describe('ChatContextController', () => {
  it('guards the active scope and rejects malformed arithmetic/source output', async () => {
    const service = createService();
    const controller = new ChatContextController(service);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    await expect(controller.getScopeState(chatComposerScopeInput('/other', 'conversation-1'))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    vi.mocked(service.getScopeState).mockResolvedValueOnce({
      ...healthyState(),
      budget: { ...healthyState().budget, remainingTokens: 1 },
    });
    await expect(controller.getScopeState(scope)).rejects.toMatchObject({ code: 'IPC_ERROR' });

    vi.mocked(service.getScopeState).mockResolvedValueOnce({
      ...healthyState(),
      sources: [...healthyState().sources].reverse(),
    });
    await expect(controller.getScopeState(scope)).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('drops stale list success and failure after a scope replacement', async () => {
    let resolve!: (state: ChatContextScopeState) => void;
    let reject!: (cause: Error) => void;
    const service = createService({
      getScopeState: vi.fn()
        .mockImplementationOnce(() => new Promise<ChatContextScopeState>((resolver) => { resolve = resolver; }))
        .mockImplementationOnce(() => new Promise<ChatContextScopeState>((_resolve, rejecter) => { reject = rejecter; })),
    });
    const controller = new ChatContextController(service);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const staleSuccess = controller.getScopeState(scope);
    controller.setActiveScope('/other', 'conversation-2');
    resolve(healthyState());
    await expect(staleSuccess).resolves.toBeNull();

    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const staleFailure = controller.getScopeState(scope);
    controller.setActiveScope('/other', 'conversation-2');
    reject(new Error('late failure'));
    await expect(staleFailure).resolves.toBeNull();
  });

  it('validates compacting-to-completed updates and drops a stale canonical result', async () => {
    const compactingCheckpoint = checkpoint('compacting');
    const completedCheckpoint = checkpoint('completed');
    const compactingState = contextState({ status: 'compacting', activeCheckpoint: compactingCheckpoint });
    const completedState = completedContextState(completedCheckpoint);
    let resolve!: (result: ChatContextCompactionResult) => void;
    const service = createService({
      compact: vi.fn(async (_input, onUpdate) => {
        onUpdate({ kind: 'started', state: compactingState, checkpoint: compactingCheckpoint });
        return new Promise<ChatContextCompactionResult>((resolver) => { resolve = resolver; });
      }),
    });
    const controller = new ChatContextController(service);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const updates = vi.fn();
    const action = controller.compact({ ...scope, trigger: 'manual' }, updates);
    expect(updates).toHaveBeenCalledWith(expect.objectContaining({ kind: 'started' }));
    controller.setActiveScope('/other', 'conversation-2');
    resolve({ ...scope, state: completedState, checkpoint: completedCheckpoint });
    await expect(action).resolves.toBeNull();
  });

  it('rejects checkpoint identity rewrites and invalid generation jumps', async () => {
    const completedCheckpoint = checkpoint('completed');
    const completed = completedContextState(completedCheckpoint);
    const service = createService({ getScopeState: vi.fn().mockResolvedValue(completed) });
    const controller = new ChatContextController(service);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    await expect(controller.getScopeState(scope)).resolves.toMatchObject({ generation: 2 });

    const rewritten = { ...completedCheckpoint, summary: 'rewritten summary' };
    vi.mocked(service.getScopeState).mockResolvedValueOnce({
      ...completed,
      activeCheckpoint: rewritten,
      checkpoints: [rewritten],
    });
    await expect(controller.getScopeState(scope)).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const generationFourCheckpoint = { ...completedCheckpoint, id: 'checkpoint-4', generation: 4 };
    vi.mocked(service.getScopeState).mockResolvedValueOnce({
      ...completed,
      generation: 4,
      activeCheckpoint: generationFourCheckpoint,
      checkpoints: [generationFourCheckpoint],
    });
    await expect(controller.getScopeState(scope)).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });
});

function createService(overrides: Partial<ChatContextService> = {}): ChatContextService {
  const completedCheckpoint = checkpoint('completed');
  return {
    getScopeState: vi.fn(async () => healthyState()),
    compact: vi.fn(async (_input, onUpdate) => {
      const state = completedContextState(completedCheckpoint);
      onUpdate({ kind: 'completed', state, checkpoint: completedCheckpoint });
      return { ...scope, state, checkpoint: completedCheckpoint };
    }),
    followScope: vi.fn(async () => null),
    ...overrides,
  };
}

function healthyState(): ChatContextScopeState {
  return contextState();
}

function contextState(overrides: Partial<ChatContextScopeState> = {}): ChatContextScopeState {
  const sources = CHAT_CONTEXT_SOURCE_ORDER.map((kind, index) => ({
    kind,
    label: kind,
    description: `${kind} source`,
    tokens: index < 2 ? 500 : 0,
    injectionStatus: index < 2 ? 'included' as const : 'excluded' as const,
  }));
  return {
    ...scope,
    generation: 1,
    status: 'healthy',
    automaticCompactionPending: false,
    budget: createChatContextBudget({
      maxTokens: 8_192,
      usedTokens: 1_000,
      reservedTokens: 1_024,
      warningAtTokens: 5_200,
      criticalAtTokens: 6_400,
      projectedQueuedTokens: 0,
    }),
    sources,
    activeCheckpoint: null,
    checkpoints: [],
    ...overrides,
  };
}

function completedContextState(completedCheckpoint: ChatContextCheckpoint): ChatContextScopeState {
  return contextState({
    generation: 2,
    activeCheckpoint: completedCheckpoint,
    checkpoints: [completedCheckpoint],
  });
}

function checkpoint(status: ChatContextCheckpoint['status']): ChatContextCheckpoint {
  const sources = contextState().sources;
  return {
    id: 'checkpoint-2',
    generation: 2,
    trigger: 'manual',
    status,
    compactedThroughSequence: 12,
    beforeTokens: 6_500,
    afterTokens: status === 'completed' ? 1_000 : null,
    summary: status === 'completed' ? 'Compacted summary' : '',
    retainedFacts: status === 'completed' ? ['Canonical history remains complete'] : [],
    sources,
    startedAt: '2026-07-19T00:00:00.000Z',
    endedAt: status === 'compacting' ? null : '2026-07-19T00:00:01.000Z',
    error: status === 'failed' ? 'Mock failure' : null,
  };
}
