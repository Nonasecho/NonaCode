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

describe('Sidebar workspace conversation tree', () => {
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

  it('nests the conversation list under the selected workspace only', () => {
    const { rerender, props } = renderSidebar();

    const catalog = screen.getByRole('region', { name: '会话目录' });
    expect(catalog).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除右侧边栏重复的工具选项' })).toHaveAttribute('aria-pressed', 'true');
    expect(catalog.compareDocumentPosition(screen.getByRole('button', { name: 'NonaCode：/mock/workspace' }))
      & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

    rerender(<Sidebar {...props} activeWorkspace={workspaces[1]} conversations={[]} conversationTotal={0} activeConversationId={null} />);
    expect(screen.queryByRole('button', { name: '移除右侧边栏重复的工具选项' })).not.toBeInTheDocument();
    expect(screen.getByText('暂无会话')).toBeInTheDocument();
  });

  it('places an add-conversation control before each workspace delete action', () => {
    const { props } = renderSidebar();

    fireEvent.click(screen.getByRole('button', { name: '在 NonaCode 新建会话' }));
    expect(props.onConversationCreate).toHaveBeenCalledWith(workspaces[0]);

    fireEvent.click(screen.getByRole('button', { name: '在 Default Project 新建会话' }));
    expect(props.onConversationCreate).toHaveBeenCalledWith(workspaces[1]);

    const historyRow = screen.getByRole('button', {
      name: 'Default Project：/home/user/projects/default-project',
    }).parentElement as HTMLElement;
    const add = screen.getByRole('button', { name: '在 Default Project 新建会话' });
    const remove = screen.getByRole('button', { name: '从列表移除 Default Project' });
    expect(historyRow.contains(add)).toBe(true);
    expect(historyRow.contains(remove)).toBe(true);
    expect(
      add.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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
    expect(screen.getByRole('button', { name: '在 NonaCode 新建会话' })).toBeDisabled();

    rerender(<Sidebar {...props} mutation="__refresh__" />);
    expect(add).toHaveAttribute('aria-busy', 'false');
    expect(refresh).toHaveAttribute('aria-busy', 'true');

    rerender(<Sidebar {...props} mutation={workspaces[1].path} />);
    expect(add).toHaveAttribute('aria-busy', 'false');
    expect(refresh).toHaveAttribute('aria-busy', 'false');
    expect(active).toHaveAttribute('aria-busy', 'false');
    expect(history).toHaveAttribute('aria-busy', 'true');
  });

  it('does not expose a workspace/conversation split separator', () => {
    renderSidebar();
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
  });
});
