import { describe, expect, it } from 'vitest';
import {
  CHAT_CONTEXT_SOURCE_ORDER,
  chatContextBudgetIsValid,
  chatContextCheckpointIsValid,
  chatContextSourcesAreValid,
  chatContextStateFollows,
  chatContextStateIsValid,
  cloneChatContextScopeState,
  createChatContextBudget,
  deriveChatContextStatus,
  type ChatContextCheckpoint,
  type ChatContextScopeState,
  type ChatContextSourceSnapshot,
} from './chatContext';

const sources: ChatContextSourceSnapshot[] = CHAT_CONTEXT_SOURCE_ORDER.map((kind, index) => ({
  kind,
  label: kind,
  description: `${kind} source`,
  tokens: index < 3 ? 400 : 0,
  injectionStatus: index < 3 ? 'included' : 'deferred',
}));

function checkpoint(status: ChatContextCheckpoint['status'] = 'completed'): ChatContextCheckpoint {
  return {
    id: 'checkpoint-1',
    generation: 2,
    trigger: 'automatic',
    status,
    compactedThroughSequence: 12,
    beforeTokens: 6_500,
    afterTokens: status === 'completed' ? 1_200 : null,
    summary: status === 'completed' ? 'Stable compacted summary' : '',
    retainedFacts: status === 'completed' ? ['Canonical history remains complete'] : [],
    sources,
    startedAt: '2026-07-19T00:00:00.000Z',
    endedAt: status === 'compacting' ? null : '2026-07-19T00:00:01.000Z',
    error: status === 'failed' ? 'Mock compaction failed' : null,
  };
}

function state(overrides: Partial<ChatContextScopeState> = {}): ChatContextScopeState {
  const usedTokens = sources.reduce((total, source) => total + source.tokens, 0);
  return {
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-architecture',
    generation: 1,
    status: 'healthy',
    automaticCompactionPending: false,
    budget: createChatContextBudget({
      maxTokens: 8_192,
      usedTokens,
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

describe('chat context domain', () => {
  it('derives exact budget arithmetic and threshold status', () => {
    const healthy = createChatContextBudget({
      maxTokens: 8_192,
      usedTokens: 4_000,
      reservedTokens: 1_024,
      warningAtTokens: 5_200,
      criticalAtTokens: 6_400,
      projectedQueuedTokens: 900,
    });
    expect(healthy.remainingTokens).toBe(3_168);
    expect(chatContextBudgetIsValid(healthy)).toBe(true);
    expect(deriveChatContextStatus(healthy)).toBe('healthy');
    expect(deriveChatContextStatus({ ...healthy, usedTokens: 5_200, remainingTokens: 1_968 })).toBe('warning');
    expect(deriveChatContextStatus({ ...healthy, usedTokens: 6_400, remainingTokens: 768 })).toBe('critical');
    expect(chatContextBudgetIsValid({ ...healthy, remainingTokens: 1 })).toBe(false);
  });

  it('validates ordered sources and checkpoint terminal shapes', () => {
    expect(chatContextSourcesAreValid(sources)).toBe(true);
    expect(chatContextSourcesAreValid([...sources].reverse())).toBe(false);
    expect(chatContextCheckpointIsValid(checkpoint())).toBe(true);
    expect(chatContextCheckpointIsValid(checkpoint('failed'))).toBe(true);
    expect(chatContextCheckpointIsValid({ ...checkpoint('failed'), afterTokens: 1_200 })).toBe(false);
  });

  it('accepts compacting, failed and completed generation transitions but rejects rewrites', () => {
    const initial = state();
    const compactingCheckpoint = checkpoint('compacting');
    const compacting = state({ status: 'compacting', activeCheckpoint: compactingCheckpoint });
    const completedCheckpoint = checkpoint();
    const completedSources = sources.map((source) => ({ ...source }));
    const completed = state({
      generation: 2,
      activeCheckpoint: completedCheckpoint,
      checkpoints: [completedCheckpoint],
      sources: completedSources,
      budget: createChatContextBudget({
        maxTokens: 8_192,
        usedTokens: 1_200,
        reservedTokens: 1_024,
        warningAtTokens: 5_200,
        criticalAtTokens: 6_400,
        projectedQueuedTokens: 0,
      }),
    });
    expect(chatContextStateIsValid(initial)).toBe(true);
    expect(chatContextStateIsValid(compacting)).toBe(true);
    expect(chatContextStateIsValid(completed)).toBe(true);
    expect(chatContextStateFollows(initial, compacting)).toBe(true);
    expect(chatContextStateFollows(compacting, completed)).toBe(true);
    expect(chatContextStateFollows(completed, {
      ...completed,
      checkpoints: [{ ...completedCheckpoint, summary: 'rewritten' }],
      activeCheckpoint: { ...completedCheckpoint, summary: 'rewritten' },
    })).toBe(false);
  });

  it('deep clones checkpoints, facts and source projections', () => {
    const completedCheckpoint = checkpoint();
    const original = state({
      generation: 2,
      activeCheckpoint: completedCheckpoint,
      checkpoints: [completedCheckpoint],
    });
    const cloned = cloneChatContextScopeState(original);
    cloned.checkpoints[0].retainedFacts[0] = 'changed';
    cloned.sources[0].tokens = 999;
    expect(original.checkpoints[0].retainedFacts[0]).toBe('Canonical history remains complete');
    expect(original.sources[0].tokens).toBe(400);
  });
});
