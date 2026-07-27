import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../domain/workspace';
import type { ConversationSummary } from '../domain/conversation';
import { healthFixture } from '../mocks/fixtures/healthFixture';
import { Sidebar } from './Sidebar';

const workspaces: Workspace[] = [
  {
    id: 'workspace-default',
    name: 'NonaCode',
    path: '/mock/workspace',
    kind: 'default',
    status: 'available',
    lastOpenedAt: null,
  },
  {
    id: 'workspace-second',
    name: 'Default Project',
    path: '/home/user/projects/default-project',
    kind: 'history',
    status: 'available',
    lastOpenedAt: null,
  },
];

const conversations: ConversationSummary[] = [
  {
    id: 'conversation-1',
    workspacePath: '/mock/workspace',
    title: '移除右侧边栏重复的工具选项',
    preview: 'A preview',
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T00:00:00.000Z',
    pinned: false,
    unreadCount: 0,
    shareState: 'private',
  },
];

const health = healthFixture;

function renderSidebar(overrides: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  const props: React.ComponentProps<typeof Sidebar> = {
    collapsed: false,
    onToggle: vi.fn(),
    activeView: 'workbench',
    onNavigate: vi.fn(),
    health,
    workspaces,
    activeWorkspace: workspaces[0],
    loading: false,
    mutation: null,
    interactionDisabled: false,
    error: null,
    onWorkspaceAdd: vi.fn(),
    onWorkspaceRefresh: vi.fn(),
    onWorkspaceSelect: vi.fn(),
    onWorkspaceRemove: vi.fn(),
    conversations,
    conversationTotal: conversations.length,
    activeConversationId: conversations[0].id,
    conversationLoading: false,
    conversationLoadingMore: false,
    conversationMutation: null,
    conversationError: null,
    conversationHasMore: false,
    conversationStatusMessage: '',
    onConversationCreate: vi.fn(),
    onConversationRefresh: vi.fn(),
    onConversationLoadMore: vi.fn(),
    onConversationSelect: vi.fn(),
    onConversationRename: vi.fn(),
    onConversationDelete: vi.fn(),
    onConversationTogglePinned: vi.fn(),
    onConversationToggleShared: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<Sidebar {...props} />) };
}

describe('Sidebar split layout', () => {
  it('renders compact single-line workspace rows with actions still accessible', () => {
    const { props } = renderSidebar();

    const active = screen.getByRole('button', { name: 'NonaCode：/mock/workspace' });
    expect(active).toHaveAttribute('aria-pressed', 'true');
    // 路径不再以可见文本渲染（节省空间），但保留在 title 提示中
    expect(screen.queryByText('/mock/workspace')).not.toBeInTheDocument();
    expect(active).toHaveAttribute('title', '/mock/workspace');

    const history = screen.getByRole('button', {
      name: 'Default Project：/home/user/projects/default-project',
    });
    expect(history).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(history);
    expect(props.onWorkspaceSelect).toHaveBeenCalledWith(workspaces[1]);

    fireEvent.click(screen.getByRole('button', { name: '从列表移除 Default Project' }));
    expect(props.onWorkspaceRemove).toHaveBeenCalledWith(workspaces[1]);
  });

  it('keeps add, refresh, and row pending feedback scoped to their controls', () => {
    const { props, rerender } = renderSidebar({ mutation: '__add__', interactionDisabled: true });
    const add = screen.getByRole('button', { name: '添加工作空间' });
    const refresh = screen.getByRole('button', { name: '刷新工作空间' });
    const active = screen.getByRole('button', { name: 'NonaCode：/mock/workspace' });
    const history = screen.getByRole('button', {
      name: 'Default Project：/home/user/projects/default-project',
    });

    expect(add).toHaveAttribute('aria-busy', 'true');
    expect(refresh).toHaveAttribute('aria-busy', 'false');
    expect(active).toHaveAttribute('aria-busy', 'false');

    rerender(<Sidebar {...props} mutation="__refresh__" />);
    expect(add).toHaveAttribute('aria-busy', 'false');
    expect(refresh).toHaveAttribute('aria-busy', 'true');

    rerender(<Sidebar {...props} mutation={workspaces[1].path} />);
    expect(add).toHaveAttribute('aria-busy', 'false');
    expect(refresh).toHaveAttribute('aria-busy', 'false');
    expect(active).toHaveAttribute('aria-busy', 'false');
    expect(history).toHaveAttribute('aria-busy', 'true');
  });

  it('exposes an accessible split separator and supports keyboard resizing', () => {
    renderSidebar();
    const separator = screen.getByRole('separator', { name: '调整工作空间与会话高度' });

    expect(separator).toHaveAttribute('aria-orientation', 'horizontal');
    expect(separator).toHaveAttribute('aria-valuenow', '50');

    fireEvent.keyDown(separator, { key: 'ArrowDown' });
    expect(separator).toHaveAttribute('aria-valuenow', '55');

    fireEvent.keyDown(separator, { key: 'ArrowUp' });
    expect(separator).toHaveAttribute('aria-valuenow', '50');

    fireEvent.keyDown(separator, { key: 'Home' });
    expect(separator).toHaveAttribute('aria-valuenow', '20');

    fireEvent.keyDown(separator, { key: 'End' });
    expect(separator).toHaveAttribute('aria-valuenow', '80');
  });

  it('supports pointer dragging with clamped bounds', () => {
    renderSidebar();
    const separator = screen.getByRole('separator', { name: '调整工作空间与会话高度' });

    const container = separator.parentElement as HTMLElement;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      height: 500,
      left: 0,
      right: 272,
      bottom: 600,
      width: 272,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    } as DOMRect);

    fireEvent.pointerDown(separator, { clientY: 225, pointerId: 1 });
    expect(separator).toHaveAttribute('aria-valuenow', '25');

    fireEvent.pointerMove(separator, { clientY: 475, pointerId: 1 });
    expect(separator).toHaveAttribute('aria-valuenow', '75');

    // 拖出上下边界时夹紧到 20% / 80%
    fireEvent.pointerMove(separator, { clientY: 40, pointerId: 1 });
    expect(separator).toHaveAttribute('aria-valuenow', '20');
    fireEvent.pointerMove(separator, { clientY: 900, pointerId: 1 });
    expect(separator).toHaveAttribute('aria-valuenow', '80');

    fireEvent.pointerUp(separator, { pointerId: 1 });
    expect(separator).toHaveAttribute('aria-valuenow', '80');

    // 指针结束后再次移动不再改变位置
    fireEvent.pointerMove(separator, { clientY: 200, pointerId: 1 });
    expect(separator).toHaveAttribute('aria-valuenow', '80');
  });
});
