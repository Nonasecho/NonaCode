import { describe, expect, it } from 'vitest';
import {
  cloneChatQueuedTurn,
  cloneChatTurnQueueSnapshot,
  queuedTurnSendInput,
  type ChatQueuedTurn,
} from './chatTurnQueue';

const item: ChatQueuedTurn = {
  id: 'queue-1',
  workspacePath: '/mock/workspace',
  conversationId: 'conversation-1',
  content: 'next turn',
  context: {
    workingDirectory: '/mock/workspace',
    modelId: 'gpt-5-codex',
    modeId: 'agent',
    attachments: [{ id: 'a', name: 'a.md', path: '/a.md', mimeType: 'text/markdown', sizeBytes: 1 }],
  },
  estimatedTokens: 260,
  position: 1,
  status: 'queued',
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
  error: null,
};

describe('chatTurnQueue domain', () => {
  it('returns detached queue and send snapshots', () => {
    const cloned = cloneChatQueuedTurn(item);
    const snapshot = cloneChatTurnQueueSnapshot({
      workspacePath: item.workspacePath,
      conversationId: item.conversationId,
      paused: false,
      items: [item],
    });
    const send = queuedTurnSendInput(item);

    cloned.context.attachments[0].name = 'changed';
    snapshot.items[0].context.attachments[0].name = 'snapshot changed';
    send.context.attachments[0].name = 'send changed';
    expect(item.context.attachments[0].name).toBe('a.md');
  });
});
