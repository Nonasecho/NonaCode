import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { historySearchInput, loadHistorySegmentInput } from '../domain/historySearch';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockHistorySearchService } from './MockHistorySearchService';

async function settle<T>(pending: Promise<T>, ms: number): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms);
  return pending;
}

describe('MockHistorySearchService', () => {
  let runtime: ScenarioRuntime;
  let service: MockHistorySearchService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
    runtime = new ScenarioRuntime();
    service = new MockHistorySearchService(runtime);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('filters assistant matches before paginating user results', async () => {
    const page = await settle(service.search(historySearchInput('/mock/workspace', 'adapter', null, null, 3)), 70);

    expect(page.total).toBe(6);
    expect(page.items).toHaveLength(3);
    expect(page.items.every((item) => item.role === 'user')).toBe(true);
    expect(page.items.map((item) => item.messageId)).not.toContain('message-pipeline-assistant-2');
    expect(page.nextCursor).toBe('3');
    for (const result of page.items) {
      expect(result.snippet.text.slice(result.snippet.matchStart, result.snippet.matchEnd).toLocaleLowerCase()).toBe('adapter');
      expect(result.locator.messageId).toBe(result.messageId);
    }
  });

  it('filters by conversation and appends a non-overlapping second page', async () => {
    const filtered = await settle(service.search(historySearchInput(
      '/mock/workspace',
      'adapter',
      'conversation-architecture',
      null,
      10,
    )), 70);
    expect(filtered.items.map((item) => item.messageId)).toEqual([
      'message-architecture-user-3',
      'message-architecture-user-1',
    ]);

    const first = await settle(service.search(historySearchInput('/mock/workspace', 'adapter', null, null, 2)), 70);
    const second = await settle(service.search(historySearchInput('/mock/workspace', 'adapter', null, first.nextCursor, 2)), 70);
    expect(new Set([...first.items, ...second.items].map((item) => item.messageId)).size).toBe(4);
  });

  it('keeps workspace results isolated', async () => {
    const posix = await settle(service.search(historySearchInput('/home/user/projects/posix-project', 'adapter')), 70);
    expect(posix.items).toHaveLength(1);
    expect(posix.items[0].messageId).toBe('message-posix-user-1');

    const empty = await settle(service.search(historySearchInput('D:\\code\\WindowsProject', 'adapter')), 70);
    expect(empty).toMatchObject({ items: [], total: 0, nextCursor: null });
  });

  it('loads assistant context around an exact locator target', async () => {
    const search = await settle(service.search(historySearchInput(
      '/mock/workspace',
      'workspace adapter',
      'conversation-architecture',
    )), 70);
    const target = search.items[0];
    const segment = await settle(service.loadSegment(loadHistorySegmentInput('/mock/workspace', target.locator, 1)), 55);

    expect(segment.targetMessageId).toBe('message-architecture-user-3');
    expect(segment.messages.map((message) => message.id)).toEqual([
      'message-architecture-assistant-2',
      'message-architecture-user-3',
      'message-architecture-assistant-4',
    ]);
  });

  it('normalizes injected errors and records search/locator events without data mutation', async () => {
    runtime.injectError('history.search', new Error('search failed'));
    await expect(service.search(historySearchInput('/mock/workspace', 'adapter'))).rejects.toThrow('search failed');
    runtime.clearError('history.search');

    const page = await settle(service.search(historySearchInput('/mock/workspace', 'adapter')), 70);
    const locatorFailure = expect(service.loadSegment(loadHistorySegmentInput('/mock/workspace', {
      conversationId: page.items[0].conversationId,
      messageId: 'missing',
      sequence: 99,
    }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await vi.advanceTimersByTimeAsync(55);
    await locatorFailure;
    expect(runtime.getEvents()).toEqual(['history.search', 'history.search', 'history.loadSegment']);
  });

  it('rejects invalid cursors, limits and locator sequences', async () => {
    const badCursor = expect(service.search(historySearchInput('/mock/workspace', 'adapter', null, 'bad'))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await vi.advanceTimersByTimeAsync(70);
    await badCursor;

    const badLimit = expect(service.search(historySearchInput('/mock/workspace', 'adapter', null, null, 0))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await vi.advanceTimersByTimeAsync(70);
    await badLimit;

    const badLocator = expect(service.loadSegment(loadHistorySegmentInput('/mock/workspace', {
      conversationId: 'conversation-architecture',
      messageId: 'message-architecture-user-3',
      sequence: 100,
    }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await vi.advanceTimersByTimeAsync(55);
    await badLocator;
  });
});
