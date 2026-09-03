import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  createChatTurnQueueSnapshotPayload,
  createChatTurnQueueEnqueueResultPayload,
  createChatTurnQueueClaimResultPayload,
  CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
  CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
} from '../../../test/tauriPayloadFixtures';
import {
  mapChatTurnQueueSnapshotIpc,
  mapChatQueuedTurnIpc,
  mapChatTurnQueueEnqueueResultIpc,
  mapChatTurnQueueClaimResultIpc,
} from './chatTurnQueueMapper';

const SCOPE = {
  workspacePath: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
  conversationId: CHAT_TURN_QUEUE_FIXTURE_CONVERSATION,
};

describe('chatTurnQueueMapper', () => {
  it('maps a valid snapshot payload into a detached domain value', () => {
    const payload = createChatTurnQueueSnapshotPayload();
    const snapshot = mapChatTurnQueueSnapshotIpc(payload, SCOPE);

    expect(snapshot.workspacePath).toBe(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE);
    expect(snapshot.conversationId).toBe(CHAT_TURN_QUEUE_FIXTURE_CONVERSATION);
    expect(snapshot.paused).toBe(false);
    expect(snapshot.items).toHaveLength(1);
    const item = snapshot.items[0];
    expect(item.id).toBe('queue-turn-1');
    expect(item.content).toBe('How does the queue map payloads?');
    expect(item.status).toBe('queued');
    expect(item.position).toBe(0);
    expect(item.estimatedTokens).toBe(42);
    expect(item.error).toBeNull();
    expect(item.context).toEqual({
      workingDirectory: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      attachments: [],
    });
    // Detachment: the mapper must not hand back the fixture's reference graph.
    expect(snapshot.items).not.toBe(payload.items);
    expect(item).not.toBe(payload.items[0]);
    expect(item.context).not.toBe(payload.items[0].context);
  });

  it('maps a new Auto Work queued turn without modeId and preserves its one-request constraint', () => {
    const payload = createChatTurnQueueSnapshotPayload();
    const { modeId: _legacyModeId, ...context } = payload.items[0].context;
    payload.items[0] = {
      ...payload.items[0],
      context: {
        ...context,
        taskConstraint: { requestedAction: 'execute', reviewPolicy: 'strict' },
      },
    };

    const snapshot = mapChatTurnQueueSnapshotIpc(payload, SCOPE);

    expect(snapshot.items[0].context).toEqual({
      workingDirectory: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
      modelId: 'gpt-5-codex',
      taskConstraint: { requestedAction: 'execute', reviewPolicy: 'strict' },
      attachments: [],
    });
  });

  it('preserves a non-null error and blocked status on a queued turn', () => {
    const payload = createChatTurnQueueSnapshotPayload();
    payload.items[0] = {
      ...payload.items[0],
      status: 'blocked',
      error: 'provider rate-limited the request',
    };
    const snapshot = mapChatTurnQueueSnapshotIpc(payload, SCOPE);
    expect(snapshot.items[0].status).toBe('blocked');
    expect(snapshot.items[0].error).toBe('provider rate-limited the request');
  });

  it('maps a valid enqueue result payload into a detached domain value', () => {
    const payload = createChatTurnQueueEnqueueResultPayload();
    const result = mapChatTurnQueueEnqueueResultIpc(payload, SCOPE);

    expect(result.workspacePath).toBe(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE);
    expect(result.conversationId).toBe(CHAT_TURN_QUEUE_FIXTURE_CONVERSATION);
    expect(result.item.id).toBe(payload.item.id);
    expect(result.acceptedContext.modelId).toBe('gpt-5-codex');
    expect(result.snapshot.items).toHaveLength(1);
    expect(result.acceptedContext).not.toBe(payload.acceptedContext);
    expect(result.item).not.toBe(payload.item);
    expect(result.snapshot).not.toBe(payload.snapshot);
  });

  it('maps an Auto Work enqueue result whose item and accepted context omit modeId', () => {
    const payload = createChatTurnQueueEnqueueResultPayload();
    const { modeId: _itemLegacyMode, ...itemContext } = payload.item.context;
    const { modeId: _acceptedLegacyMode, ...acceptedContext } = payload.acceptedContext;
    const { modeId: _snapshotLegacyMode, ...snapshotContext } = payload.snapshot.items[0].context;
    payload.item = { ...payload.item, context: { ...itemContext, taskConstraint: { requestedAction: 'auto', reviewPolicy: 'auto' } } };
    payload.acceptedContext = { ...acceptedContext, taskConstraint: { requestedAction: 'auto', reviewPolicy: 'auto' } };
    payload.snapshot.items[0] = { ...payload.snapshot.items[0], context: { ...snapshotContext, taskConstraint: { requestedAction: 'auto', reviewPolicy: 'auto' } } };

    const result = mapChatTurnQueueEnqueueResultIpc(payload, SCOPE);

    expect(result.acceptedContext).toEqual({
      workingDirectory: CHAT_TURN_QUEUE_FIXTURE_WORKSPACE,
      modelId: 'gpt-5-codex',
      taskConstraint: { requestedAction: 'auto', reviewPolicy: 'auto' },
      attachments: [],
    });
    expect(result.item.context).not.toHaveProperty('modeId');
    expect(result.snapshot.items[0].context).not.toHaveProperty('modeId');
  });

  it('rejects a queue context whose legacy mode conflicts with taskConstraint', () => {
    const payload = createChatTurnQueueSnapshotPayload();
    payload.items[0] = {
      ...payload.items[0],
      context: {
        ...payload.items[0].context,
        taskConstraint: { requestedAction: 'plan', reviewPolicy: 'auto' },
      },
    };

    expectIpcMapperError(() => mapChatTurnQueueSnapshotIpc(payload, SCOPE), {
      context: { detail: 'legacy mode conflicts with taskConstraint' },
    });
  });

  it('maps a claim result with a claimed item', () => {
    const payload = createChatTurnQueueClaimResultPayload(true);
    const result = mapChatTurnQueueClaimResultIpc(payload, SCOPE);

    expect(result.item).not.toBeNull();
    expect(result.item?.id).toBe(payload.item?.id);
    expect(result.item?.status).toBe('sending');
    expect(result.snapshot.items).toHaveLength(1);
    expect(result.item).not.toBe(payload.item);
  });

  it('maps a claim result with a null item when the queue is empty or paused', () => {
    const payload = createChatTurnQueueClaimResultPayload(false);
    const result = mapChatTurnQueueClaimResultIpc(payload, SCOPE);

    expect(result.item).toBeNull();
    expect(result.snapshot.items).toHaveLength(1);
  });

  it('rejects a snapshot whose scope does not match the request', () => {
    const payload = createChatTurnQueueSnapshotPayload();

    expectIpcMapperError(
      () => mapChatTurnQueueSnapshotIpc(payload, { workspacePath: 'D:/other', conversationId: 'other-conv' }),
      { message: 'Invalid ChatTurnQueue snapshot payload' },
    );
  });

  it('rejects an enqueue result whose scope does not match the request', () => {
    const payload = createChatTurnQueueEnqueueResultPayload();

    expectIpcMapperError(
      () => mapChatTurnQueueEnqueueResultIpc(payload, { workspacePath: 'D:/other', conversationId: 'other-conv' }),
      { message: 'Invalid ChatTurnQueue enqueue result payload' },
    );
  });

  it('rejects a claim result whose scope does not match the request', () => {
    const payload = createChatTurnQueueClaimResultPayload(true);

    expectIpcMapperError(
      () => mapChatTurnQueueClaimResultIpc(payload, { workspacePath: 'D:/other', conversationId: 'other-conv' }),
      { message: 'Invalid ChatTurnQueue claim result payload' },
    );
  });

  it.each([
    ['workspacePath missing', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({ ...p, workspacePath: 123 }), 'workspacePath'],
    ['paused not a boolean', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({ ...p, paused: 'yes' }), 'paused'],
    ['items not an array', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({ ...p, items: 'no' }), 'items'],
    ['item id wrong type', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({
      ...p,
      items: [{ ...p.items[0], id: 5 }],
    }), 'id'],
    ['item status unsupported', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({
      ...p,
      items: [{ ...p.items[0], status: 'pending' }],
    }), 'status'],
    ['item estimatedTokens wrong type', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({
      ...p,
      items: [{ ...p.items[0], estimatedTokens: 'big' }],
    }), 'estimatedTokens'],
    ['item error wrong type', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({
      ...p,
      items: [{ ...p.items[0], error: 7 }],
    }), 'error'],
    ['item context missing', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({
      ...p,
      items: [{ ...p.items[0], context: null }],
    }), 'context'],
    ['item context modeId unsupported', (p: ReturnType<typeof createChatTurnQueueSnapshotPayload>) => ({
      ...p,
      items: [{ ...p.items[0], context: { ...p.items[0].context, modeId: 'pair' } }],
    }), 'modeId'],
  ])('rejects a malformed snapshot payload where %s', (_label, mutate, fieldHint) => {
    const payload = createChatTurnQueueSnapshotPayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatTurnQueueSnapshotIpc(malformed, SCOPE));
    expect(error.message).toContain(fieldHint);
  });

  it.each([
    ['item missing', (p: ReturnType<typeof createChatTurnQueueEnqueueResultPayload>) => ({ ...p, item: null }), 'item'],
    ['acceptedContext missing', (p: ReturnType<typeof createChatTurnQueueEnqueueResultPayload>) => ({ ...p, acceptedContext: 'no' }), 'acceptedContext'],
    ['snapshot missing', (p: ReturnType<typeof createChatTurnQueueEnqueueResultPayload>) => ({ ...p, snapshot: null }), 'snapshot'],
    ['item content wrong type', (p: ReturnType<typeof createChatTurnQueueEnqueueResultPayload>) => ({
      ...p,
      item: { ...p.item, content: 9 },
    }), 'content'],
  ])('rejects a malformed enqueue result payload where %s', (_label, mutate, fieldHint) => {
    const payload = createChatTurnQueueEnqueueResultPayload();
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatTurnQueueEnqueueResultIpc(malformed, SCOPE));
    expect(error.message).toContain(fieldHint);
  });

  it.each([
    ['snapshot missing', (p: ReturnType<typeof createChatTurnQueueClaimResultPayload>) => ({ ...p, snapshot: 'no' }), 'snapshot'],
    ['item is a number', (p: ReturnType<typeof createChatTurnQueueClaimResultPayload>) => ({ ...p, item: 5 }), 'item'],
  ])('rejects a malformed claim result payload where %s', (_label, mutate, fieldHint) => {
    const payload = createChatTurnQueueClaimResultPayload(true);
    const malformed = mutate(payload);

    const error = expectIpcMapperError(() => mapChatTurnQueueClaimResultIpc(malformed, SCOPE));
    expect(error.message).toContain(fieldHint);
  });

  it('maps a bare queued turn value through the item helper', () => {
    const payload = createChatTurnQueueSnapshotPayload().items[0];
    const item = mapChatQueuedTurnIpc(payload, 'unit item');
    expect(item.id).toBe('queue-turn-1');
    expect(item.workspacePath).toBe(CHAT_TURN_QUEUE_FIXTURE_WORKSPACE);
    expect(item).not.toBe(payload);
  });
});
