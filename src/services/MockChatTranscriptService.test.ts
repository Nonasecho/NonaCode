import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatTranscriptInput } from '../domain/chatTranscript';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockChatTranscriptService } from './MockChatTranscriptService';

async function settle<T>(pending: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(65);
  return pending;
}

describe('MockChatTranscriptService', () => {
  let runtime: ScenarioRuntime;
  let service: MockChatTranscriptService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    service = new MockChatTranscriptService(runtime);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the latest page in display order and loads a non-overlapping older page', async () => {
    const latest = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
    )));

    expect(latest.total).toBe(12);
    expect(latest.olderCursor).toBe('4');
    expect(latest.items.map((message) => message.sequence)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);

    const older = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      latest.olderCursor,
    )));
    expect(older.olderCursor).toBeNull();
    expect(older.items.map((message) => message.sequence)).toEqual([1, 2, 3, 4]);
    expect(new Set([...older.items, ...latest.items].map((message) => message.id)).size).toBe(12);
  });

  it('progresses through multiple opaque older cursors', async () => {
    const latest = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      null,
      3,
    )));
    const second = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      latest.olderCursor,
      3,
    )));
    const third = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      second.olderCursor,
      3,
    )));

    expect(latest.items.map((message) => message.sequence)).toEqual([10, 11, 12]);
    expect(second.items.map((message) => message.sequence)).toEqual([7, 8, 9]);
    expect(third.items.map((message) => message.sequence)).toEqual([4, 5, 6]);
    expect(third.olderCursor).toBe('3');
  });

  it('keeps workspace and conversation scopes isolated and supports empty conversations', async () => {
    const posix = await settle(service.listMessages(chatTranscriptInput(
      '/home/user/projects/posix-project',
      'conversation-posix-notes',
    )));
    expect(posix.items.map((message) => message.id)).toEqual([
      'message-posix-user-1',
      'message-posix-assistant-2',
    ]);

    const empty = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-created-at-runtime',
    )));
    expect(empty).toMatchObject({ items: [], total: 0, olderCursor: null });
  });

  it('returns detached message copies', async () => {
    const first = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-untracked-file',
    )));
    first.items[0].content = 'mutated';

    const second = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-untracked-file',
    )));
    expect(second.items[0].content).toBe('为什么还有个未跟踪的文件？');
  });

  it('records events and exposes injected errors without mutating fixtures', async () => {
    runtime.injectError('chat.listMessages', new Error('transcript failed'));
    await expect(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
    ))).rejects.toThrow('transcript failed');
    runtime.clearError('chat.listMessages');

    const recovered = await settle(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      null,
      1,
    )));
    expect(recovered.items).toHaveLength(1);
    expect(runtime.getEvents()).toEqual(['chat.listMessages', 'chat.listMessages']);
  });

  it('rejects blank scopes, malformed cursors and invalid limits', async () => {
    const blankScope = expect(service.listMessages(chatTranscriptInput('', 'conversation-architecture')))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(65);
    await blankScope;

    const badCursor = expect(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      'bad',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(65);
    await badCursor;

    const outsideCursor = expect(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      '99',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(65);
    await outsideCursor;

    const badLimit = expect(service.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
      null,
      0,
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(65);
    await badLimit;
  });
});
