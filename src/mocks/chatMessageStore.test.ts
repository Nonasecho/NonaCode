import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../domain/chatTranscript';
import { MockChatMessageStore } from './chatMessageStore';

function userMessage(id: string, sequence: number): ChatMessage {
  return {
    id,
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-architecture',
    role: 'user',
    content: id,
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence,
  };
}

describe('MockChatMessageStore', () => {
  it('returns detached initial messages and computes scope-local sequences', () => {
    const store = new MockChatMessageStore();
    const first = store.listMessages();
    expect(store.nextSequence('/mock/workspace', 'conversation-architecture')).toBe(13);
    expect(store.nextSequence('/mock/workspace', 'conversation-empty')).toBe(1);

    first[0].content = 'mutated';
    expect(store.listMessages()[0].content).not.toBe('mutated');
  });

  it('appends a detached message and resets to the canonical fixture', () => {
    const store = new MockChatMessageStore();
    const appended = store.append(userMessage('message-user-new', 13));
    appended.content = 'mutated result';

    expect(store.listMessages().find((message) => message.id === 'message-user-new')?.content).toBe('message-user-new');
    expect(store.nextSequence('/mock/workspace', 'conversation-architecture')).toBe(14);
    store.reset();
    expect(store.listMessages().some((message) => message.id === 'message-user-new')).toBe(false);
    expect(store.nextSequence('/mock/workspace', 'conversation-architecture')).toBe(13);
  });

  it('rejects duplicate IDs and non-next sequences without mutation', () => {
    const store = new MockChatMessageStore();
    expect(() => store.append(userMessage('message-architecture-user-1', 13))).toThrow('already exists');
    expect(() => store.append(userMessage('message-user-gap', 20))).toThrow('sequence must be 13');
    expect(store.nextSequence('/mock/workspace', 'conversation-architecture')).toBe(13);
  });
});
