import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import { mapMessageBusSnapshotIpc } from './messageBusMapper';

const participants = [
  {
    id: 'orchestrator-main',
    kind: 'orchestrator',
    displayName: 'Nona Orchestrator',
    role: 'Coordinates work',
  },
  {
    id: 'research-specialist',
    kind: 'subagent',
    displayName: 'Research Specialist',
    role: 'Collects evidence',
  },
];

function createSnapshotPayload() {
  return {
    workspacePath: '/workspace/alpha',
    revision: 4,
    agentCatalogRevision: 3,
    capabilities: {
      delivery: 'simulated',
      execution: 'unavailable',
      persistence: 'config',
      scope: 'workspace',
    },
    participants: participants.map((participant) => ({ ...participant })),
    messages: [
      {
        id: 'message-1',
        sentAt: '2026-07-18T00:00:00.000Z',
        outcome: 'simulated',
        source: { ...participants[0] },
        target: { ...participants[1] },
        body: 'Inspect the policy boundary.',
      },
      {
        id: 'message-2',
        sentAt: '2026-07-18T00:01:00.000Z',
        outcome: 'simulated',
        source: { ...participants[1] },
        target: { ...participants[0] },
        body: 'The boundary remains simulated.',
      },
    ],
    hasMore: false,
  };
}

describe('messageBusMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapMessageBusSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.participants[0]).not.toBe(payload.participants[0]);
    expect(snapshot.messages[0]).not.toBe(payload.messages[0]);
    expect(snapshot.messages[0].source).not.toBe(payload.messages[0].source);
  });

  it('accepts the Mock session-only persistence so both routes share one mapper', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapMessageBusSnapshotIpc({
      ...payload,
      capabilities: { ...payload.capabilities, persistence: 'session-only' },
    });

    expect(snapshot.capabilities.persistence).toBe('session-only');
  });

  it('accepts a truncated page that reports older messages', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapMessageBusSnapshotIpc({ ...payload, hasMore: true });

    expect(snapshot.hasMore).toBe(true);
    expect(snapshot.messages).toHaveLength(2);
  });

  it('treats an absent has-more flag as an untruncated page', () => {
    const { hasMore: _hasMore, ...withoutFlag } = createSnapshotPayload();

    expect(mapMessageBusSnapshotIpc(withoutFlag).hasMore).toBe(false);
  });

  it.each([
    ['workspacePath', 7],
    ['workspacePath', null],
    ['revision', '3'],
    ['revision', null],
    ['agentCatalogRevision', false],
    ['participants', {}],
    ['participants', null],
    ['messages', {}],
    ['messages', null],
    ['hasMore', 'yes'],
    ['hasMore', null],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({ ...createSnapshotPayload(), [field]: value }),
      { context: { context: 'message bus snapshot', field } },
    );
  });

  it.each([[null], ['config'], [[]]])('rejects a non-record capabilities payload %s', (value) => {
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({ ...createSnapshotPayload(), capabilities: value }),
      { context: { context: 'message bus snapshot capabilities', field: 'payload' } },
    );
  });

  it.each([
    ['delivery', 'persisted'],
    ['execution', 'simulated'],
    ['persistence', 'database'],
    ['scope', 'application'],
  ])('rejects unsupported capability enum %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, [field]: value },
      }),
      { context: { context: 'message bus snapshot capabilities', field, value } },
    );
  });

  it('rejects a capability record missing a required field', () => {
    const payload = createSnapshotPayload();
    const { scope: _scope, ...partial } = payload.capabilities;
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({ ...payload, capabilities: partial }),
      { context: { context: 'message bus snapshot capabilities', field: 'scope' } },
    );
  });

  it.each([
    ['id', 7],
    ['id', null],
    ['kind', 'superagent'],
    ['displayName', 12],
    ['role', null],
  ])('rejects malformed participant field %s', (field, value) => {
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({
        ...createSnapshotPayload(),
        participants: [{ ...participants[0], [field]: value }, { ...participants[1] }],
      }),
      { context: { context: 'message bus snapshot participant 0', field } },
    );
  });

  it.each([
    ['id', 7],
    ['sentAt', 0],
    ['outcome', 'delivered'],
    ['body', 3],
  ])('rejects malformed message field %s', (field, value) => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({
        ...payload,
        messages: [{ ...payload.messages[0], [field]: value }, payload.messages[1]],
      }),
      { context: { context: 'message bus snapshot message 0', field } },
    );
  });

  it('rejects a non-record message source and target identity', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({
        ...payload,
        messages: [{ ...payload.messages[0], source: 'orchestrator-main' }, payload.messages[1]],
      }),
      { context: { context: 'message bus snapshot message 0 source', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({
        ...payload,
        messages: [{ ...payload.messages[0], target: null }, payload.messages[1]],
      }),
      { context: { context: 'message bus snapshot message 0 target', field: 'payload' } },
    );
  });

  it('rejects a non-record message entry and a non-record snapshot payload', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({ ...payload, messages: [null] }),
      { context: { context: 'message bus snapshot message 0', field: 'payload' } },
    );
    expectIpcMapperError(() => mapMessageBusSnapshotIpc('tauri'), {
      context: { context: 'message bus snapshot', field: 'payload' },
    });
  });

  it('rejects domain invariants that survive field-level decoding', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({ ...payload, revision: 0 }),
      { context: { context: 'message bus snapshot' }, message: 'Invalid message bus snapshot payload' },
    );
    // Non-chronological sentAt order violates the domain ordering rule.
    const messages = [payload.messages[1], payload.messages[0]];
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({ ...payload, messages }),
    );
    // Same participant in source and target violates the distinct rule.
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({
        ...payload,
        messages: [{
          ...payload.messages[0],
          source: { ...participants[0] },
          target: { ...participants[0] },
        }, payload.messages[1]],
      }),
    );
    // Blank display name survives field decoding but violates the domain rules.
    expectIpcMapperError(
      () => mapMessageBusSnapshotIpc({
        ...payload,
        participants: [{ ...participants[0], displayName: '  ' }, { ...participants[1] }],
      }),
    );
  });
});
