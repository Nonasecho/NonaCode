import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ConversationSummary } from '../../domain/conversation';
import {
  ConversationCatalogPanel,
  type ConversationCatalogPanelActions,
  type ConversationCatalogPanelProps,
  type ConversationCatalogPanelState,
} from './ConversationCatalogPanel';

type PanelFlatProps = ConversationCatalogPanelState & ConversationCatalogPanelActions;

const conversation: ConversationSummary = {
  id: 'conversation-1',
  workspacePath: '/mock/workspace',
  title: 'A conversation',
  preview: 'A preview',
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
  pinned: false,
  unreadCount: 2,
  shareState: 'private',
};

function createPanelProps(
  overrides: Partial<PanelFlatProps> = {},
): ConversationCatalogPanelProps {
  const flat: PanelFlatProps = {
    conversations: [conversation],
    total: 1,
    activeConversationId: conversation.id,
    loading: false,
    loadingMore: false,
    mutation: null,
    error: null,
    hasMore: false,
    statusMessage: '',
    onRefresh: vi.fn(),
    onLoadMore: vi.fn(),
    onSelect: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  return {
    state: {
      conversations: flat.conversations,
      total: flat.total,
      activeConversationId: flat.activeConversationId,
      loading: flat.loading,
      loadingMore: flat.loadingMore,
      mutation: flat.mutation,
      error: flat.error,
      hasMore: flat.hasMore,
      statusMessage: flat.statusMessage,
    },
    actions: {
      onRefresh: flat.onRefresh,
      onLoadMore: flat.onLoadMore,
      onSelect: flat.onSelect,
      onRename: flat.onRename,
      onDelete: flat.onDelete,
    },
  };
}

function renderPanel(overrides: Partial<PanelFlatProps> = {}) {
  const props = createPanelProps(overrides);
  return { ...render(<ConversationCatalogPanel {...props} />), props };
}

describe('ConversationCatalogPanel', () => {
  it('renders loading, empty, and retry states as a nested list', () => {
    const onRefresh = vi.fn();
    const { rerender } = renderPanel({ loading: true, conversations: [], onRefresh });
    expect(screen.getByRole('status', { name: '正在加载会话' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建会话' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '刷新会话' })).not.toBeInTheDocument();

    rerender(
      <ConversationCatalogPanel
        {...createPanelProps({ conversations: [], error: 'catalog failed', onRefresh, loading: false })}
      />,
    );
    expect(screen.getByText('catalog failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试会话加载' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText('暂无会话')).toBeInTheDocument();
  });

  it('supports direct hover rename and delete buttons with keyboard rename confirm', () => {
    const onRename = vi.fn();
    const onDelete = vi.fn();
    renderPanel({ onRename, onDelete });

    expect(screen.getByRole('button', { name: 'A conversation' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /会话操作/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重命名' }));
    const input = screen.getByRole('textbox', { name: '重命名 A conversation' });
    fireEvent.change(input, { target: { value: 'Renamed conversation' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRename).toHaveBeenCalledWith(conversation, 'Renamed conversation');

    fireEvent.click(screen.getByRole('button', { name: '删除会话' }));
    expect(onDelete).toHaveBeenCalledWith(conversation);
  });

  it('loads more pages from the nested conversation list', () => {
    const onLoadMore = vi.fn();
    renderPanel({ onLoadMore, hasMore: true });

    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});
