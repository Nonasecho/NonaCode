import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  CHAT_STREAMING_FIXTURE_CONVERSATION,
  CHAT_STREAMING_FIXTURE_WORKSPACE,
  createChatStreamingResultPayload,
  createChatToolDecisionResultPayload,
  createChatToolScopeStatePayload,
  createStreamEventPayload,
} from '../../../test/tauriPayloadFixtures';
import {
  mapChatStreamingResultIpc,
  mapChatToolDecisionResultIpc,
  mapChatToolScopeStateIpc,
  mapStreamEventIpc,
} from './chatStreamingMapper';

describe('chatStreamingMapper', () => {
  it('maps a valid stream event into a detached domain update', () => {
    const payload = createStreamEventPayload('contentDelta');
    const update = mapStreamEventIpc(payload);

    expect(update.kind).toBe('contentDelta');
    expect(update.message.id).toBe(payload.message.id);
    expect(update.message.role).toBe('assistant');
    // Detachment: the mapper must not hand back the fixture's reference graph.
    expect(update.message).not.toBe(payload.message);
  });

  it('decodes every supported stream event kind', () => {
    const kinds = [
      'started',
      'retryStarted',
      'thinkingDelta',
      'contentDelta',
      'usage',
      'toolRequested',
      'toolApproved',
      'toolRejected',
      'toolStarted',
      'toolSucceeded',
      'toolFailed',
      'toolCancelled',
      'completed',
      'stopped',
      'failed',
    ] as const;
    for (const kind of kinds) {
      expect(mapStreamEventIpc(createStreamEventPayload(kind)).kind).toBe(kind);
    }
  });

  it('maps a valid streaming result into a detached domain value', () => {
    const payload = createChatStreamingResultPayload();
    const result = mapChatStreamingResultIpc(payload);

    expect(result.workspacePath).toBe(CHAT_STREAMING_FIXTURE_WORKSPACE);
    expect(result.conversationId).toBe(CHAT_STREAMING_FIXTURE_CONVERSATION);
    expect(result.message.id).toBe(payload.message.id);
    expect(result.message).not.toBe(payload.message);
  });

  it('maps an active tool scope state with a message', () => {
    const payload = createChatToolScopeStatePayload(false);
    const state = mapChatToolScopeStateIpc(payload);

    expect(state.workspacePath).toBe(CHAT_STREAMING_FIXTURE_WORKSPACE);
    expect(state.conversationId).toBe(CHAT_STREAMING_FIXTURE_CONVERSATION);
    expect(state.message).not.toBeNull();
    expect(state.message?.id).toBe(payload.message!.id);
    expect(state.message).not.toBe(payload.message);
  });

  it('maps an idle tool scope state with a null message', () => {
    const payload = createChatToolScopeStatePayload(true);
    const state = mapChatToolScopeStateIpc(payload);

    expect(state.workspacePath).toBe(CHAT_STREAMING_FIXTURE_WORKSPACE);
    expect(state.conversationId).toBe(CHAT_STREAMING_FIXTURE_CONVERSATION);
    expect(state.message).toBeNull();
  });

  it('maps a valid tool decision result into a detached domain value', () => {
    const payload = createChatToolDecisionResultPayload();
    const result = mapChatToolDecisionResultIpc(payload);

    expect(result.workspacePath).toBe(CHAT_STREAMING_FIXTURE_WORKSPACE);
    expect(result.conversationId).toBe(CHAT_STREAMING_FIXTURE_CONVERSATION);
    expect(result.message.id).toBe(payload.message.id);
    expect(result.message).not.toBe(payload.message);
  });

  it.each([
    ['kind missing', (p: ReturnType<typeof createStreamEventPayload>) => ({ ...p, kind: 5 }), 'kind'],
    ['kind unsupported', (p: ReturnType<typeof createStreamEventPayload>) => ({ ...p, kind: 'delta' }), 'kind'],
    ['message missing', (p: ReturnType<typeof createStreamEventPayload>) => ({ ...p, message: null }), 'message'],
    ['message role unsupported', (p: ReturnType<typeof createStreamEventPayload>) => ({ ...p, message: { ...p.message, role: 'system' } }), 'role'],
  ])('rejects a malformed stream event where %s', (_label, mutate, fieldHint) => {
    const payload = createStreamEventPayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapStreamEventIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });

  it.each([
    ['workspacePath missing', (p: ReturnType<typeof createChatStreamingResultPayload>) => ({ ...p, workspacePath: 1 }), 'workspacePath'],
    ['conversationId missing', (p: ReturnType<typeof createChatStreamingResultPayload>) => ({ ...p, conversationId: null }), 'conversationId'],
    ['message missing', (p: ReturnType<typeof createChatStreamingResultPayload>) => ({ ...p, message: 'no' }), 'message'],
  ])('rejects a malformed streaming result where %s', (_label, mutate, fieldHint) => {
    const payload = createChatStreamingResultPayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatStreamingResultIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });

  it.each([
    ['message is a number', (p: ReturnType<typeof createChatToolScopeStatePayload>) => ({ ...p, message: 3 }), 'message'],
    ['workspacePath missing', (p: ReturnType<typeof createChatToolScopeStatePayload>) => ({ ...p, workspacePath: false }), 'workspacePath'],
  ])('rejects a malformed tool scope state where %s', (_label, mutate, fieldHint) => {
    const payload = createChatToolScopeStatePayload(false);
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatToolScopeStateIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });

  it('rejects a tool scope state whose message field is absent', () => {
    const payload = createChatToolScopeStatePayload(false) as unknown as Record<string, unknown>;
    delete payload.message;

    expectIpcMapperError(() => mapChatToolScopeStateIpc(payload), { message: 'message' });
  });

  it.each([
    ['message missing', (p: ReturnType<typeof createChatToolDecisionResultPayload>) => ({ ...p, message: null }), 'message'],
    ['conversationId wrong type', (p: ReturnType<typeof createChatToolDecisionResultPayload>) => ({ ...p, conversationId: 7 }), 'conversationId'],
  ])('rejects a malformed tool decision result where %s', (_label, mutate, fieldHint) => {
    const payload = createChatToolDecisionResultPayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatToolDecisionResultIpc(malformed));
    expect(error.message).toContain(fieldHint);
  });
});
