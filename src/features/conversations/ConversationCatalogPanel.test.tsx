import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ConversationSummary } from '../../domain/conversation';
import { ConversationCatalogPanel } from './ConversationCatalogPanel';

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
  overrides: Partial<React.ComponentProps<typeof ConversationCatalogPanel>> = {},
): React.ComponentProps<typeof ConversationCatalogPanel> {
  return {
    conversations: [conversation],
    total: 1,
    activeConversationId: conversation.id,
    loading: false,
    loadingMore: false,
    mutation: null,
    error: null,
    hasMore: false,
    statusMessage: '',
    onCreate: vi.fn(),
    onRefresh: vi.fn(),
    onLoadMore: vi.fn(),
    onSelect: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onTogglePinned: vi.fn(),
    onToggleShared: vi.fn(),
    ...overrides,
  };
}

function renderPanel(overrides: Partial<React.ComponentProps<typeof ConversationCatalogPanel>> = {}) {
  const props = createPanelProps(overrides);
  return { ...render(<ConversationCatalogPanel {...props} />), props };
}

describe('ConversationCatalogPanel', () => {
  it('renders loading, empty, and retry states', () => {
    const onRefresh = vi.fn();
    const { rerender } = renderPanel({ loading: true, conversations: [], onRefresh });
    expect(screen.getByRole('status', { name: '正在加载会话' })).toBeInTheDocument();

    rerender(
      <ConversationCatalogPanel
        {...createPanelProps({ conversations: [], error: 'catalog failed', onRefresh })}
        loading={false}
      />,
    );
    expect(screen.getByText('catalog failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试会话加载' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText('暂无会话')).toBeInTheDocument();
  });

  it('supports keyboard rename and menu actions with accessible labels', () => {
    const onRename = vi.fn();
    const onTogglePinned = vi.fn();
    const onToggleShared = vi.fn();
    const onDelete = vi.fn();
    renderPanel({ onRename, onTogglePinned, onToggleShared, onDelete });

    expect(screen.getByRole('button', { name: 'A conversation，2 条未读' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '打开 A conversation 的会话操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }));
    const input = screen.getByRole('textbox', { name: '重命名 A conversation' });
    fireEvent.change(input, { target: { value: 'Renamed conversation' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRename).toHaveBeenCalledWith(conversation, 'Renamed conversation');

    fireEvent.click(screen.getByRole('button', { name: '打开 A conversation 的会话操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '固定会话' }));
    expect(onTogglePinned).toHaveBeenCalledWith(conversation);

    fireEvent.click(screen.getByRole('button', { name: '打开 A conversation 的会话操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '开启分享' }));
    expect(onToggleShared).toHaveBeenCalledWith(conversation);

    fireEvent.click(screen.getByRole('button', { name: '打开 A conversation 的会话操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '删除会话' }));
    expect(onDelete).toHaveBeenCalledWith(conversation);
  });

  it('loads more pages and exposes create/refresh controls', () => {
    const onCreate = vi.fn();
    const onRefresh = vi.fn();
    const onLoadMore = vi.fn();
    renderPanel({ onCreate, onRefresh, onLoadMore, hasMore: true });

    fireEvent.click(screen.getByRole('button', { name: '新建会话' }));
    fireEvent.click(screen.getByRole('button', { name: '刷新会话' }));
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});
