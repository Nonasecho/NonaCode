import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  CHAT_CONTEXT_FIXTURE_CONVERSATION,
  CHAT_CONTEXT_FIXTURE_WORKSPACE,
  createChatContextCompactionResultPayload,
  createChatContextCompactionUpdatePayload,
  createChatContextScopeStatePayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapChatContextCompactionResultIpc,
  mapChatContextCompactionUpdateIpc,
  mapChatContextScopeStateIpc,
} from './chatContextMapper';

describe('chatContextMapper', () => {
  it('maps a valid scope state into a detached domain value', () => {
    const payload = createChatContextScopeStatePayload();
    const state = mapChatContextScopeStateIpc(payload);

    expect(state.workspacePath).toBe(CHAT_CONTEXT_FIXTURE_WORKSPACE);
    expect(state.conversationId).toBe(CHAT_CONTEXT_FIXTURE_CONVERSATION);
    expect(state.generation).toBe(1);
    expect(state.status).toBe('healthy');
    expect(state.automaticCompactionPending).toBe(false);
    expect(state.budget.maxTokens).toBe(8_192);
    expect(state.sources).toHaveLength(6);
    expect(state.activeCheckpoint).toBeNull();
    expect(state.checkpoints).toEqual([]);
    // Detachment: the mapper must not hand back the fixture's references.
    expect(state.budget).not.toBe(payload.budget);
    expect(state.sources).not.toBe(payload.sources);
    expect(state.sources[0]).not.toBe(payload.sources[0]);
  });

  it('preserves the budget invariant that usedTokens equals the sum of source tokens', () => {
    const payload = createChatContextScopeStatePayload();
    const state = mapChatContextScopeStateIpc(payload);

    expect(state.budget.usedTokens).toBe(state.sources.reduce((total, source) => total + source.tokens, 0));
  });

  it('maps an active scope state carrying a compacting checkpoint', () => {
    const payload = createChatContextCompactionUpdatePayload('started').state;
    const state = mapChatContextScopeStateIpc(payload);

    expect(state.status).toBe('compacting');
    expect(state.activeCheckpoint).not.toBeNull();
    expect(state.activeCheckpoint?.status).toBe('compacting');
    expect(state.activeCheckpoint?.afterTokens).toBeNull();
    expect(state.activeCheckpoint).not.toBe(payload.activeCheckpoint);
    expect(state.activeCheckpoint?.sources).not.toBe(payload.activeCheckpoint?.sources);
  });

  it('decodes every supported status, injection status, and source kind', () => {
    const statuses = ['healthy', 'warning', 'critical', 'compacting', 'failed'] as const;
    for (const status of statuses) {
      const payload = createChatContextScopeStatePayload({ status });
      expect(mapChatContextScopeStateIpc(payload).status).toBe(status);
    }
  });

  it.each([
    ['workspacePath missing', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, workspacePath: 1 }), 'workspacePath'],
    ['conversationId missing', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, conversationId: null }), 'conversationId'],
    ['generation wrong type', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, generation: '1' }), 'generation'],
    ['status unsupported', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, status: 'ok' }), 'status'],
    ['automaticCompactionPending wrong type', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, automaticCompactionPending: 'no' }), 'automaticCompactionPending'],
    ['budget missing', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, budget: null }), 'budget'],
    ['budget maxTokens wrong type', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, budget: { ...p.budget, maxTokens: '8192' } }), 'maxTokens'],
    ['sources missing', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, sources: null }), 'sources'],
    ['source kind unsupported', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, sources: [{ ...p.sources[0], kind: 'plugin' }, ...p.sources.slice(1)] }), 'kind'],
    ['source injectionStatus unsupported', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, sources: [{ ...p.sources[0], injectionStatus: 'pending' }, ...p.sources.slice(1)] }), 'injectionStatus'],
    ['activeCheckpoint wrong type', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, activeCheckpoint: 'no' }), 'checkpoint'],
    ['checkpoints missing', (p: ReturnType<typeof createChatContextScopeStatePayload>) => ({ ...p, checkpoints: 'no' }), 'checkpoints'],
  ])('rejects a malformed scope state where %s', (_label, mutate, fieldHint) => {
    const payload = createChatContextScopeStatePayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatContextScopeStateIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });

  it('rejects a payload that is not a plain object', () => {
    expectIpcMapperError(() => mapChatContextScopeStateIpc(null));
    expectIpcMapperError(() => mapChatContextScopeStateIpc([1, 2, 3]));
  });

  it('maps a started compaction update into a detached domain update', () => {
    const payload = createChatContextCompactionUpdatePayload('started');
    const update = mapChatContextCompactionUpdateIpc(payload);

    expect(update.kind).toBe('started');
    expect(update.state.status).toBe('compacting');
    expect(update.checkpoint.status).toBe('compacting');
    expect(update.state).not.toBe(payload.state);
    expect(update.checkpoint).not.toBe(payload.checkpoint);
  });

  it('maps a completed compaction update', () => {
    const payload = createChatContextCompactionUpdatePayload('completed');
    const update = mapChatContextCompactionUpdateIpc(payload);

    expect(update.kind).toBe('completed');
    expect(update.checkpoint.status).toBe('completed');
    expect(update.checkpoint.afterTokens).not.toBeNull();
    expect(update.checkpoint.endedAt).not.toBeNull();
    expect(update.checkpoint.error).toBeNull();
  });

  it('maps a failed compaction update', () => {
    const payload = createChatContextCompactionUpdatePayload('failed');
    const update = mapChatContextCompactionUpdateIpc(payload);

    expect(update.kind).toBe('failed');
    expect(update.checkpoint.status).toBe('failed');
    expect(update.checkpoint.error).toBe('summarize step failed');
    expect(update.checkpoint.afterTokens).toBeNull();
  });

  it.each([
    ['kind missing', (p: ReturnType<typeof createChatContextCompactionUpdatePayload>) => ({ ...p, kind: 5 }), 'kind'],
    ['kind unsupported', (p: ReturnType<typeof createChatContextCompactionUpdatePayload>) => ({ ...p, kind: 'progress' }), 'kind'],
    ['state missing', (p: ReturnType<typeof createChatContextCompactionUpdatePayload>) => ({ ...p, state: null }), 'state'],
    ['checkpoint missing', (p: ReturnType<typeof createChatContextCompactionUpdatePayload>) => ({ ...p, checkpoint: 'no' }), 'checkpoint'],
  ])('rejects a malformed compaction update where %s', (_label, mutate, fieldHint) => {
    const payload = createChatContextCompactionUpdatePayload('started');
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatContextCompactionUpdateIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });

  it('maps a valid compaction result into a detached domain value', () => {
    const payload = createChatContextCompactionResultPayload();
    const result = mapChatContextCompactionResultIpc(payload);

    expect(result.workspacePath).toBe(CHAT_CONTEXT_FIXTURE_WORKSPACE);
    expect(result.conversationId).toBe(CHAT_CONTEXT_FIXTURE_CONVERSATION);
    expect(result.state.generation).toBe(2);
    expect(result.checkpoint.status).toBe('completed');
    expect(result.state).not.toBe(payload.state);
    expect(result.checkpoint).not.toBe(payload.checkpoint);
    expect(result.state.checkpoints[0]).not.toBe(payload.state.checkpoints[0]);
  });

  it.each([
    ['workspacePath missing', (p: ReturnType<typeof createChatContextCompactionResultPayload>) => ({ ...p, workspacePath: false }), 'workspacePath'],
    ['conversationId missing', (p: ReturnType<typeof createChatContextCompactionResultPayload>) => ({ ...p, conversationId: 7 }), 'conversationId'],
    ['state missing', (p: ReturnType<typeof createChatContextCompactionResultPayload>) => ({ ...p, state: 'no' }), 'state'],
    ['checkpoint missing', (p: ReturnType<typeof createChatContextCompactionResultPayload>) => ({ ...p, checkpoint: null }), 'checkpoint'],
    ['checkpoint status unsupported', (p: ReturnType<typeof createChatContextCompactionResultPayload>) => ({ ...p, checkpoint: { ...p.checkpoint, status: 'unknown' } }), 'status'],
    ['checkpoint retainedFacts wrong element', (p: ReturnType<typeof createChatContextCompactionResultPayload>) => ({ ...p, checkpoint: { ...p.checkpoint, retainedFacts: [1] } }), 'retainedFacts[0]'],
    ['checkpoint endedAt wrong type', (p: ReturnType<typeof createChatContextCompactionResultPayload>) => ({ ...p, checkpoint: { ...p.checkpoint, endedAt: 3 } }), 'endedAt'],
  ])('rejects a malformed compaction result where %s', (_label, mutate, fieldHint) => {
    const payload = createChatContextCompactionResultPayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatContextCompactionResultIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });
});
