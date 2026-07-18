import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { HistorySearchService } from '../../contracts/HistorySearchService';
import type { ConversationSummary } from '../../domain/conversation';
import type { HistoryMessageSegment, HistorySearchPage } from '../../domain/historySearch';
import { HistorySearchController } from './HistorySearchController';
import { HistorySearchPanel } from './HistorySearchPanel';

const conversation: ConversationSummary = {
  id: 'conversation-architecture',
  workspacePath: '/mock/workspace',
  title: 'Project Architecture Overview',
  preview: 'Preview',
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
  pinned: true,
  unreadCount: 0,
  shareState: 'private',
};

const resultPage: HistorySearchPage = {
  workspacePath: '/mock/workspace',
  query: 'adapter',
  conversationId: null,
  items: [{
    messageId: 'message-1',
    conversationId: conversation.id,
    conversationTitle: conversation.title,
    role: 'user',
    createdAt: '2026-07-18T00:00:00.000Z',
    snippet: { text: 'typed adapter boundary', matchStart: 6, matchEnd: 13 },
    locator: { conversationId: conversation.id, messageId: 'message-1', sequence: 1 },
  }],
  nextCursor: null,
  total: 1,
};

const segment: HistoryMessageSegment = {
  workspacePath: '/mock/workspace',
  conversationId: conversation.id,
  conversationTitle: conversation.title,
  targetMessageId: 'message-1',
  messages: [{
    id: 'message-1',
    workspacePath: '/mock/workspace',
    conversationId: conversation.id,
    role: 'user',
    content: 'typed adapter boundary',
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence: 1,
  }],
};

function renderSearch(serviceOverrides: Partial<HistorySearchService> = {}) {
  const service: HistorySearchService = {
    search: vi.fn().mockResolvedValue(resultPage),
    loadSegment: vi.fn().mockResolvedValue(segment),
    ...serviceOverrides,
  };
  const controller = new HistorySearchController(service);
  controller.setActiveWorkspacePath('/mock/workspace');
  const onClose = vi.fn();
  const onLocated = vi.fn();
  render(
    <HistorySearchPanel
      controller={controller}
      workspacePath="/mock/workspace"
      conversations={[conversation]}
      onClose={onClose}
      onLocated={onLocated}
    />,
  );
  return { service, onClose, onLocated };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function flushPromises(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('HistorySearchPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces queries and does not call the service for blank input', async () => {
    const { service } = renderSearch();
    expect(service.search).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), { target: { value: 'adapter' } });
    await advance(249);
    expect(service.search).not.toHaveBeenCalled();
    await advance(1);
    expect(service.search).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: `定位到 ${conversation.title} 中的消息` })).toHaveTextContent('typed adapter boundary');

    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    await advance(300);
    expect(service.search).toHaveBeenCalledTimes(1);
  });

  it('changes the conversation filter and appends the next page', async () => {
    const nextPage: HistorySearchPage = {
      ...resultPage,
      items: [{ ...resultPage.items[0], messageId: 'message-2', snippet: { text: 'another adapter', matchStart: 8, matchEnd: 15 } }],
      nextCursor: null,
      total: 2,
    };
    const firstPage = { ...resultPage, nextCursor: '1', total: 2 };
    const search = vi.fn().mockResolvedValueOnce(firstPage).mockResolvedValueOnce(nextPage).mockResolvedValueOnce(resultPage);
    renderSearch({ search });

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), { target: { value: 'adapter' } });
    await advance(250);
    expect(screen.getByRole('button', { name: `定位到 ${conversation.title} 中的消息` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    await flushPromises();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    fireEvent.change(screen.getByRole('combobox', { name: '筛选会话' }), { target: { value: conversation.id } });
    await advance(250);
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ conversationId: conversation.id, cursor: undefined }));
  });

  it('shows retryable errors and locates a selected result', async () => {
    const search = vi.fn().mockRejectedValueOnce(new Error('search failed')).mockResolvedValueOnce(resultPage);
    const { onLocated } = renderSearch({ search });

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), { target: { value: 'adapter' } });
    await advance(250);
    expect(screen.getByText('Error: search failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await flushPromises();
    expect(screen.getByRole('button', { name: `定位到 ${conversation.title} 中的消息` })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: `定位到 ${conversation.title} 中的消息` }));
    await flushPromises();
    expect(onLocated).toHaveBeenCalledWith(segment);
  });

  it('closes from Escape and the close button', () => {
    const { onClose } = renderSearch();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '关闭历史搜索' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
