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

function assistantMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'message-assistant-new',
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-architecture',
    role: 'assistant',
    content: '',
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence: 13,
    assistant: {
      triggerMessageId: 'message-architecture-user-11',
      runId: 'assistant-run-1',
      attempt: 1,
      status: 'pending',
      thinking: '',
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      usage: null,
      startedAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
      endedAt: null,
      error: null,
    },
    ...overrides,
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

  it('looks up and replaces detached assistant snapshots without changing identity', () => {
    const store = new MockChatMessageStore();
    store.append(assistantMessage());
    const found = store.getMessage('/mock/workspace', 'conversation-architecture', 'message-assistant-new');
    expect(found?.assistant?.status).toBe('pending');
    if (!found?.assistant) throw new Error('assistant snapshot missing');
    found.assistant.status = 'streaming';
    found.assistant.usage = { inputTokens: 10, outputTokens: 3, totalTokens: 13, elapsedMs: 80 };
    found.content = 'partial';
    const replaced = store.replaceAssistantMessage(found);
    replaced.assistant!.usage!.outputTokens = 999;

    const stored = store.getMessage('/mock/workspace', 'conversation-architecture', 'message-assistant-new');
    expect(stored).toMatchObject({ content: 'partial', assistant: { status: 'streaming' } });
    expect(stored?.assistant?.usage?.outputTokens).toBe(3);
  });

  it('rejects invalid assistant association, identity and attempt replacement', () => {
    const store = new MockChatMessageStore();
    expect(() => store.append(assistantMessage({
      assistant: { ...assistantMessage().assistant!, triggerMessageId: 'missing-user' },
    }))).toThrow('earlier user message');

    store.append(assistantMessage());
    expect(() => store.replaceAssistantMessage(assistantMessage({ sequence: 14 }))).toThrow('identity cannot change');
    expect(() => store.replaceAssistantMessage(assistantMessage({
      assistant: { ...assistantMessage().assistant!, attempt: 3, runId: 'assistant-run-3' },
    }))).toThrow('advance one step');
    expect(() => store.replaceAssistantMessage(assistantMessage({
      assistant: { ...assistantMessage().assistant!, runId: 'changed-run' },
    }))).toThrow('only on a new attempt');
  });

  it('enforces tool ownership, append order and legal same-attempt transitions', () => {
    const store = new MockChatMessageStore();
    store.append(assistantMessage());
    const pending = store.getMessage('/mock/workspace', 'conversation-architecture', 'message-assistant-new')!;
    pending.assistant!.status = 'awaitingApproval';
    pending.assistant!.toolCalls = [{
      id: 'call-1',
      assistantMessageId: pending.id,
      runId: pending.assistant!.runId,
      attempt: 1,
      tool: { id: 'tool-1', label: 'Tool', description: 'Description' },
      inputFields: [],
      approvalReason: 'Reason',
      status: 'awaitingApproval',
      requestedAt: '2026-07-18T00:00:01.000Z',
      decidedAt: null,
      startedAt: null,
      endedAt: null,
      result: null,
    }];
    store.replaceAssistantMessage(pending);

    const invalidJump = store.getMessage('/mock/workspace', 'conversation-architecture', pending.id)!;
    invalidJump.assistant!.toolCalls![0] = {
      ...invalidJump.assistant!.toolCalls![0],
      status: 'succeeded',
      decidedAt: '2026-07-18T00:00:02.000Z',
      startedAt: '2026-07-18T00:00:02.000Z',
      endedAt: '2026-07-18T00:00:03.000Z',
      result: { kind: 'success', summary: 'Done', output: 'ok', error: null, durationMs: 1 },
    };
    expect(() => store.replaceAssistantMessage(invalidJump)).toThrow('transition ordering');

    const wrongOwner = assistantMessage({
      id: 'message-assistant-owner',
      sequence: 14,
      assistant: {
        ...assistantMessage().assistant!,
        toolCalls: [{ ...pending.assistant!.toolCalls![0], assistantMessageId: 'other-message' }],
      },
    });
    expect(() => store.append(wrongOwner)).toThrow('owning response');
  });
});
