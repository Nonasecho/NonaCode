import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatTranscriptInput } from '../domain/chatTranscript';
import { createChatTranscriptPageFixture } from '../mocks/fixtures/chatTranscriptFixtures';
import type { ChatMessageSource } from '../mocks/chatMessageStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';
import { MockChatTranscriptService } from './MockChatTranscriptService';
import { TauriChatTranscriptService } from './TauriChatTranscriptService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const WORKSPACE = '/ws/a';
const CONVERSATION = 'conv-1';

type RuntimeStub = ScenarioRuntimeLike & {
  logEvent: ReturnType<typeof vi.fn>;
  maybeThrow: ReturnType<typeof vi.fn>;
  delay: ReturnType<typeof vi.fn>;
};

function createRuntime(): RuntimeStub {
  return {
    logEvent: vi.fn(),
    maybeThrow: vi.fn(),
    delay: vi.fn(async () => undefined),
  } as unknown as RuntimeStub;
}

function message(sequence: number, overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: `m-${sequence}`,
    workspacePath: WORKSPACE,
    conversationId: CONVERSATION,
    role: sequence % 2 === 0 ? 'assistant' : 'user',
    content: `content ${sequence}`,
    createdAt: `2026-01-0${sequence}T00:00:00.000Z`,
    sequence,
    ...overrides,
  };
}

/**
 * Deliberately hands the messages back out of order and mixes in messages from another
 * workspace and conversation, so the service's own filtering and ordering are what the
 * assertions actually exercise.
 */
const decoys: ChatMessage[] = [
  message(9, { workspacePath: '/ws/other' }),
  message(8, { conversationId: 'conv-other' }),
];

const store: ChatMessageSource = {
  listMessages: () => [message(4), message(1), ...decoys, message(5), message(3), message(2)],
  getMessage: () => null,
};

function scopedService(): MockChatTranscriptService {
  return new MockChatTranscriptService(createRuntime(), store);
}

function input(overrides: Partial<ChatTranscriptInput> = {}): ChatTranscriptInput {
  return { workspacePath: WORKSPACE, conversationId: CONVERSATION, ...overrides };
}

describe('ChatTranscriptService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('the adapter forwards the wire contract, defaulting cursor and limit to null', async () => {
    invokeMock.mockResolvedValue(createChatTranscriptPageFixture(WORKSPACE, CONVERSATION, [], null, 0));

    await new TauriChatTranscriptService().listMessages({ workspacePath: WORKSPACE, conversationId: CONVERSATION });

    expect(invokeMock).toHaveBeenCalledWith('chat_transcript_list_messages', {
      workspacePath: WORKSPACE,
      conversationId: CONVERSATION,
      cursor: null,
      limit: null,
    });
    // Rust deserialises these fields, so `undefined` (dropped from the payload) would be a
    // different request from an explicit `null`; the adapter must always send the key.
    const payload = invokeMock.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['conversationId', 'cursor', 'limit', 'workspacePath']);
  });

  it('the adapter passes explicit cursor and limit through unchanged', async () => {
    invokeMock.mockResolvedValue(createChatTranscriptPageFixture(WORKSPACE, CONVERSATION, [], null, 0));

    await new TauriChatTranscriptService().listMessages(input({ cursor: '3', limit: 2 }));

    expect(invokeMock).toHaveBeenCalledWith('chat_transcript_list_messages', {
      workspacePath: WORKSPACE,
      conversationId: CONVERSATION,
      cursor: '3',
      limit: 2,
    });
  });

  it('the mock returns exactly the page shape the mapper produces', async () => {
    const page = await scopedService().listMessages(input());
    const fromMapper = createChatTranscriptPageFixture(WORKSPACE, CONVERSATION, [], null, 0);

    expect(Object.keys(page).sort()).toEqual(Object.keys(fromMapper).sort());
    expect(Object.keys(page).sort()).toEqual(['conversationId', 'items', 'olderCursor', 'total', 'workspacePath']);
    // Compare against a factory-cloned message: `cloneChatMessage` materialises the
    // optional `assistant` key (as undefined), so a raw literal has one key fewer.
    const expectedMessage = createChatTranscriptPageFixture(WORKSPACE, CONVERSATION, [message(1)], null, 1).items[0];
    expect(Object.keys(page.items[0]).sort()).toEqual(Object.keys(expectedMessage).sort());
  });

  it('filters to one conversation and orders by sequence', async () => {
    const page = await scopedService().listMessages(input());

    expect(page.total).toBe(5);
    expect(page.items.map((item) => item.sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(page.olderCursor).toBeNull();
    expect(page.workspacePath).toBe(WORKSPACE);
    expect(page.conversationId).toBe(CONVERSATION);
  });

  it('pages backwards with olderCursor, matching the mock default page size', async () => {
    const first = await scopedService().listMessages(input({ limit: 2 }));
    expect(first.items.map((item) => item.sequence)).toEqual([4, 5]);
    expect(first.olderCursor).toBe('3');
    expect(first.total).toBe(5);

    const second = await scopedService().listMessages(input({ limit: 2, cursor: '3' }));
    expect(second.items.map((item) => item.sequence)).toEqual([2, 3]);
    expect(second.olderCursor).toBe('1');

    const third = await scopedService().listMessages(input({ limit: 2, cursor: '1' }));
    expect(third.items.map((item) => item.sequence)).toEqual([1]);
    expect(third.olderCursor).toBeNull();
  });

  it('reports the scenario event for the transcript read', async () => {
    const runtime = createRuntime();

    await new MockChatTranscriptService(runtime, store).listMessages(input());

    expect(runtime.logEvent).toHaveBeenCalledWith('chat.listMessages');
    expect(runtime.maybeThrow).toHaveBeenCalledWith('chat.listMessages');
  });

  it.each([
    ['blank workspace path', { workspacePath: '   ' }],
    ['blank conversation id', { conversationId: '' }],
    ['limit below range', { limit: 0 }],
    ['limit above range', { limit: 51 }],
    ['fractional limit', { limit: 2.5 }],
    ['non-numeric cursor', { cursor: 'abc' }],
    ['cursor past the end', { cursor: '99' }],
  ])('the mock rejects %s with a validation error', async (_label, overrides) => {
    await expect(scopedService().listMessages(input(overrides as Partial<ChatTranscriptInput>)))
      .rejects.toBeInstanceOf(AppError);
  });

  it('a failed IPC call surfaces as an error from the adapter', async () => {
    invokeMock.mockRejectedValue(new Error('ipc down'));

    await expect(new TauriChatTranscriptService().listMessages(input())).rejects.toThrow();
  });
});
