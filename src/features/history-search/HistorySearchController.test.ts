import { describe, expect, it, vi } from 'vitest';
import type { HistorySearchService } from '../../contracts/HistorySearchService';
import {
  historySearchInput,
  loadHistorySegmentInput,
  type HistoryMessageSegment,
  type HistorySearchPage,
} from '../../domain/historySearch';
import { HistorySearchController } from './HistorySearchController';

const page: HistorySearchPage = {
  workspacePath: '/mock/workspace',
  query: 'adapter',
  conversationId: null,
  items: [],
  nextCursor: null,
  total: 0,
};

const segment: HistoryMessageSegment = {
  workspacePath: '/mock/workspace',
  conversationId: 'conversation-architecture',
  conversationTitle: 'Architecture',
  targetMessageId: 'message-1',
  messages: [],
};

function createService(overrides: Partial<HistorySearchService> = {}): HistorySearchService {
  return {
    search: vi.fn().mockResolvedValue(page),
    loadSegment: vi.fn().mockResolvedValue(segment),
    ...overrides,
  };
}

describe('HistorySearchController', () => {
  it('returns an empty page without calling the service for a blank query', async () => {
    const service = createService();
    const controller = new HistorySearchController(service);
    controller.setActiveWorkspacePath('/mock/workspace');

    await expect(controller.search(historySearchInput('/mock/workspace', '   '))).resolves.toMatchObject({
      items: [],
      query: '',
      total: 0,
    });
    expect(service.search).not.toHaveBeenCalled();
  });

  it('rejects a request outside the active workspace', async () => {
    const service = createService();
    const controller = new HistorySearchController(service);
    controller.setActiveWorkspacePath('/mock/workspace');

    await expect(controller.search(historySearchInput('/other', 'adapter'))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(service.search).not.toHaveBeenCalled();
  });

  it('drops stale search success and failure after newer queries', async () => {
    let resolveFirst!: (value: HistorySearchPage) => void;
    let rejectSecond!: (reason: Error) => void;
    const service = createService({
      search: vi.fn()
        .mockImplementationOnce(() => new Promise<HistorySearchPage>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<HistorySearchPage>((_, reject) => { rejectSecond = reject; }))
        .mockResolvedValueOnce(page),
    });
    const controller = new HistorySearchController(service);
    controller.setActiveWorkspacePath('/mock/workspace');

    const first = controller.search(historySearchInput('/mock/workspace', 'first'));
    const second = controller.search(historySearchInput('/mock/workspace', 'second'));
    const third = controller.search(historySearchInput('/mock/workspace', 'third'));
    resolveFirst(page);
    rejectSecond(new Error('late failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    await expect(third).resolves.toEqual(page);
  });

  it('drops a locator result after workspace change', async () => {
    let resolveSegment!: (value: HistoryMessageSegment) => void;
    const service = createService({
      loadSegment: vi.fn().mockImplementation(
        () => new Promise<HistoryMessageSegment>((resolve) => { resolveSegment = resolve; }),
      ),
    });
    const controller = new HistorySearchController(service);
    controller.setActiveWorkspacePath('/mock/workspace');
    const pending = controller.loadSegment(loadHistorySegmentInput('/mock/workspace', {
      conversationId: 'conversation-architecture',
      messageId: 'message-1',
      sequence: 1,
    }));

    controller.setActiveWorkspacePath('/other');
    resolveSegment(segment);
    await expect(pending).resolves.toBeNull();
  });
});
