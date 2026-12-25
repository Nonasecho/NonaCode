import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../domain/workspace';
import type { ConversationSummary } from '../domain/conversation';
import { Sidebar, type SidebarProps } from './Sidebar';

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

function createSidebarProps(overrides: {
  navigation?: Partial<SidebarProps['navigation']>;
  workspaces?: Partial<SidebarProps['workspaces']>;
  conversationsState?: Partial<SidebarProps['conversations']['state']>;
  conversationsActions?: Partial<SidebarProps['conversations']['actions']>;
} = {}): SidebarProps {
  return {
    navigation: {
      collapsed: false,
      onToggle: vi.fn(),
      activeView: 'workbench',
      onNavigate: vi.fn(),
      ...overrides.navigation,
    },
    workspaces: {
      items: workspaces,
      activeWorkspace: workspaces[0],
      loading: false,
      mutation: null,
      interactionDisabled: false,
      error: null,
      onAdd: vi.fn(),
      onRefresh: vi.fn(),
      onSelect: vi.fn(),
      onRemove: vi.fn(),
      ...overrides.workspaces,
    },
    conversations: {
      state: {
        conversations,
        total: conversations.length,
        activeConversationId: conversations[0].id,
        loading: false,
        loadingMore: false,
        mutation: null,
        error: null,
        hasMore: false,
        statusMessage: '',
        ...overrides.conversationsState,
      },
      actions: {
        onCreate: vi.fn(),
        onRefresh: vi.fn(),
        onLoadMore: vi.fn(),
        onSelect: vi.fn(),
        onRename: vi.fn(),
        onDelete: vi.fn(),
        onTogglePinned: vi.fn(),
        onToggleShared: vi.fn(),
        ...overrides.conversationsActions,
      },
    },
  };
}

describe('Sidebar workspace conversation tree', () => {
  it('renders compact single-line workspace rows with actions still accessible', () => {
    const props = createSidebarProps();
    render(<Sidebar {...props} />);

    const active = screen.getByRole('button', { name: 'NonaCode：/mock/workspace' });
    expect(active).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('/mock/workspace')).not.toBeInTheDocument();
    expect(active).toHaveAttribute('title', '/mock/workspace');

    const history = screen.getByRole('button', {
      name: 'Default Project：/home/user/projects/default-project',
    });
    expect(history).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(history);
    expect(props.workspaces.onSelect).toHaveBeenCalledWith(workspaces[1]);

    fireEvent.click(screen.getByRole('button', { name: '从列表移除 Default Project' }));
    expect(props.workspaces.onRemove).toHaveBeenCalledWith(workspaces[1]);
  });

  it('nests the conversation list under the selected workspace only', () => {
    const props = createSidebarProps();
    const { rerender } = render(<Sidebar {...props} />);

    const catalog = screen.getByRole('region', { name: '会话目录' });
    expect(catalog).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除右侧边栏重复的工具选项' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      catalog.compareDocumentPosition(screen.getByRole('button', { name: 'NonaCode：/mock/workspace' })) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();

    const nextProps = createSidebarProps({
      workspaces: { activeWorkspace: workspaces[1] },
      conversationsState: { conversations: [], total: 0, activeConversationId: null },
    });
    rerender(<Sidebar {...nextProps} />);
    expect(screen.queryByRole('button', { name: '移除右侧边栏重复的工具选项' })).not.toBeInTheDocument();
    expect(screen.getByText('暂无会话')).toBeInTheDocument();
  });

  it('places an add-conversation control before each workspace delete action and wires primary New Chat CTA', () => {
    const props = createSidebarProps();
    render(<Sidebar {...props} />);

    fireEvent.click(screen.getByRole('button', { name: '新建对话' }));
    expect(props.conversations.actions.onCreate).toHaveBeenCalledWith(workspaces[0]);

    fireEvent.click(screen.getByRole('button', { name: '在 NonaCode 新建会话' }));
    expect(props.conversations.actions.onCreate).toHaveBeenCalledWith(workspaces[0]);

    fireEvent.click(screen.getByRole('button', { name: '在 Default Project 新建会话' }));
    expect(props.conversations.actions.onCreate).toHaveBeenCalledWith(workspaces[1]);

    const historyRow = screen.getByRole('button', {
      name: 'Default Project：/home/user/projects/default-project',
    }).parentElement as HTMLElement;
    const add = screen.getByRole('button', { name: '在 Default Project 新建会话' });
    const remove = screen.getByRole('button', { name: '从列表移除 Default Project' });
    expect(historyRow.contains(add)).toBe(true);
    expect(historyRow.contains(remove)).toBe(true);
    expect(add.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps add, refresh, and row pending feedback scoped to their controls', () => {
    const props = createSidebarProps({
      workspaces: { mutation: '__add__', interactionDisabled: true },
    });
    const { rerender } = render(<Sidebar {...props} />);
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

    rerender(
      <Sidebar
        {...createSidebarProps({
          workspaces: { mutation: '__refresh__', interactionDisabled: true },
        })}
      />,
    );
    expect(add).toHaveAttribute('aria-busy', 'false');
    expect(refresh).toHaveAttribute('aria-busy', 'true');

    rerender(
      <Sidebar
        {...createSidebarProps({
          workspaces: { mutation: workspaces[1].path, interactionDisabled: true },
        })}
      />,
    );
    expect(add).toHaveAttribute('aria-busy', 'false');
    expect(refresh).toHaveAttribute('aria-busy', 'false');
    expect(active).toHaveAttribute('aria-busy', 'false');
    expect(history).toHaveAttribute('aria-busy', 'true');
  });
});
