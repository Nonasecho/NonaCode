import { describe, expect, it } from 'vitest';
import {
  cloneMessageBusSnapshot,
  messageBusSnapshotValidationError,
  messageBusStateValidationError,
  projectMessageBusSnapshot,
  sendMessageInput,
  sendMessageInputValidationError,
} from './messageBus';

const participants = [
  {
    id: 'orchestrator-main',
    kind: 'orchestrator' as const,
    displayName: 'Nona Orchestrator',
    role: 'Coordinates work',
  },
  {
    id: 'research-specialist',
    kind: 'subagent' as const,
    displayName: 'Research Specialist',
    role: 'Collects evidence',
  },
];

const fixtureMessage = {
  id: 'message-fixture-1',
  sentAt: '2026-07-18T00:00:00.000Z',
  outcome: 'simulated' as const,
  source: { ...participants[0] },
  target: { ...participants[1] },
  body: 'Review the current execution boundary.',
};

function snapshot() {
  return projectMessageBusSnapshot(
    '/workspace',
    { revision: 1, messages: [fixtureMessage] },
    4,
    participants,
  );
}

describe('messageBus domain', () => {
  it('projects complete simulated/session-only capabilities and detached history', () => {
    const projected = snapshot();
    expect(projected).toMatchObject({
      workspacePath: '/workspace',
      revision: 1,
      agentCatalogRevision: 4,
      capabilities: {
        delivery: 'simulated',
        execution: 'unavailable',
        persistence: 'session-only',
        scope: 'workspace',
      },
    });
    expect(messageBusSnapshotValidationError(projected)).toBeNull();
    projected.messages[0].source.displayName = 'Changed';
    expect(fixtureMessage.source.displayName).toBe('Nona Orchestrator');
  });

  it('accepts the config persistence capability so both routes share one validator', () => {
    const projected = snapshot();
    const configured = {
      ...projected,
      capabilities: { ...projected.capabilities, persistence: 'config' as const },
    };
    expect(messageBusSnapshotValidationError(configured)).toBeNull();
  });

  it('normalizes authored body and constructs both optimistic revisions', () => {
    const input = sendMessageInput(
      snapshot(),
      ' orchestrator-main ',
      ' research-specialist ',
      '  Gather evidence.  ',
    );
    expect(input).toMatchObject({
      expectedRevision: 1,
      expectedAgentCatalogRevision: 4,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Gather evidence.',
    });
    expect(sendMessageInputValidationError(input)).toBeNull();
  });

  it('rejects same-agent, invalid identity, empty, untrimmed, and over-bound sends', () => {
    const valid = sendMessageInput(
      snapshot(),
      'orchestrator-main',
      'research-specialist',
      'Gather evidence.',
    );
    expect(sendMessageInputValidationError({ ...valid, targetAgentId: valid.sourceAgentId })).toContain(
      'distinct',
    );
    expect(sendMessageInputValidationError({ ...valid, sourceAgentId: 'Bad ID' })).toContain('invalid');
    expect(sendMessageInputValidationError({ ...valid, body: '' })).toContain('non-empty');
    expect(sendMessageInputValidationError({ ...valid, body: ' trailing ' })).toContain('trimmed');
    expect(sendMessageInputValidationError({ ...valid, body: 'x'.repeat(4_001) })).toContain('exceeds');
    expect(sendMessageInputValidationError({ ...valid, body: 'x'.repeat(4_000) })).toBeNull();
    expect(sendMessageInputValidationError({ ...valid, expectedAgentCatalogRevision: 0 })).toContain(
      'positive',
    );
  });

  it('validates immutable historical identities independently of current participants', () => {
    const projected = snapshot();
    const historyWithoutCurrentTarget = { ...projected, participants: [projected.participants[0]] };
    expect(messageBusSnapshotValidationError(historyWithoutCurrentTarget)).toBeNull();
    expect(messageBusSnapshotValidationError({
      ...projected,
      messages: [...projected.messages, { ...projected.messages[0] }],
    })).toContain('unique');
    expect(messageBusSnapshotValidationError({
      ...projected,
      messages: [{ ...projected.messages[0], sentAt: 'not-a-date' }],
    })).toContain('canonical ISO');
    expect(messageBusSnapshotValidationError({
      ...projected,
      messages: [{ ...projected.messages[0], sentAt: '2026-07-18T08:00:00+08:00' }],
    })).toContain('canonical ISO');
    expect(messageBusSnapshotValidationError({
      ...projected,
      capabilities: { ...projected.capabilities, delivery: 'real' },
    })).toContain('delivery capability');
    expect(messageBusSnapshotValidationError({
      ...projected,
      participants: [{ ...projected.participants[0], kind: 'worker' }],
    })).toContain('kind');
    expect(messageBusSnapshotValidationError({
      ...projected,
      messages: [{ ...projected.messages[0], outcome: 'delivered' }],
    })).toContain('outcome');
  });

  it('accepts a truncated page flag while keeping it optional and boolean', () => {
    const projected = snapshot();
    expect(messageBusSnapshotValidationError(projected)).toBeNull();
    expect(messageBusSnapshotValidationError({ ...projected, hasMore: false })).toBeNull();
    expect(messageBusSnapshotValidationError({ ...projected, hasMore: true })).toBeNull();
    expect(messageBusSnapshotValidationError({ ...projected, hasMore: 'yes' })).toBe(
      'Message Bus has-more flag must be a boolean',
    );
  });

  it('validates chronological state and clone detachment', () => {
    const projected = snapshot();
    const clone = cloneMessageBusSnapshot(projected);
    clone.participants[0].displayName = 'Changed';
    clone.messages[0].target.role = 'Changed';
    expect(projected.participants[0].displayName).toBe('Nona Orchestrator');
    expect(projected.messages[0].target.role).toBe('Collects evidence');
    expect(messageBusStateValidationError({
      revision: 1,
      messages: [
        { ...fixtureMessage, id: 'later', sentAt: '2026-07-18T00:00:01.000Z' },
        { ...fixtureMessage, id: 'earlier', sentAt: '2026-07-18T00:00:00.000Z' },
      ],
    })).toContain('chronological');
    expect(messageBusSnapshotValidationError({
      ...projected,
      participants: Array.from({ length: 65 }, (_, index) => ({
        ...participants[0],
        id: `agent-${index}`,
      })),
    })).toContain('exceed');
    expect(messageBusStateValidationError({
      revision: 1,
      messages: Array.from({ length: 501 }, (_, index) => ({
        ...fixtureMessage,
        id: `message-${index}`,
      })),
    })).toContain('exceed');
  });
});
