import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  createHookSnapshotFixture,
  createSystemToolSettingsFixture,
} from '../../mocks/fixtures/systemToolsFixtures';
import type { SystemToolsState } from '../../shared/systemToolsState';
import { I18nProvider } from '../../i18n';
import { SystemToolsView } from './SystemToolsView';

describe('SystemToolsView', () => {
  it('renders the current-worktree marker, local tabs, complete catalog, and boundary copy', () => {
    render(<SystemToolsView state={createState()} />);
    const view = screen.getByTestId('system-tools-view');
    expect(view).toHaveAttribute('data-system-tools-version', 's02');
    expect(within(view).getByRole('tab', { name: '工具权限' })).toHaveAttribute('aria-selected', 'true');
    expect(within(view).getByRole('tab', { name: 'Hooks' })).toHaveAttribute('aria-selected', 'false');
    expect(within(view).getByText('终端执行')).toBeInTheDocument();
    fireEvent.click(within(view).getByRole('tab', { name: 'Hooks' }));
    expect(within(view).getByText('after-assistant-response')).toBeInTheDocument();
    expect(within(view).getAllByText('助手响应后')).toHaveLength(2);
    expect(within(view).getByText(/会话内 Mock 配置/)).toBeInTheDocument();
  });

  it('switches the header, boundary notice, and Hook status copy when the route is persisted', () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();
    render(<SystemToolsView state={createState({
      systemToolsSnapshot: { ...tools, capabilities: { ...tools.capabilities, adapter: 'tauri', persistence: 'config' } },
      hooksSnapshot: { ...hooks, capabilities: { ...hooks.capabilities, adapter: 'tauri', persistence: 'config' } },
    })} />);
    expect(screen.getByText('权限策略与生命周期开关的持久化配置记录')).toBeInTheDocument();
    expect(screen.getByText(/这是已保存的配置记录/)).toBeInTheDocument();
    expect(screen.queryByText(/会话内 Mock 配置/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Hooks' }));
    expect(screen.getAllByText('已启用配置').length).toBeGreaterThan(0);
    expect(screen.queryByText(/已启用 Mock 投影/)).not.toBeInTheDocument();
  });

  it('forwards permission, Hook, refresh, reset, and feedback actions', () => {
    const state = createState({ feedback: '已保存' });
    render(<SystemToolsView state={state} />);
    fireEvent.change(screen.getByRole('combobox', { name: '系统工具权限 文件读取' }), {
      target: { value: 'deny' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: '系统工具权限 文件读取' }), {
      target: { value: 'unsupported-permission' },
    });
    fireEvent.click(screen.getByRole('button', { name: '刷新系统工具权限' }));
    fireEvent.click(screen.getByRole('button', { name: '恢复系统工具默认值' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Hooks' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '启用 助手响应后' }));
    fireEvent.click(screen.getByRole('button', { name: '刷新 Hooks 配置' }));
    fireEvent.click(screen.getByRole('button', { name: '恢复 Hooks 默认值' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭系统工具反馈' }));

    expect(state.setPermission).toHaveBeenCalledWith('filesystem.read', 'deny');
    expect(state.setPermission).toHaveBeenCalledTimes(1);
    expect(state.refreshSystemTools).toHaveBeenCalledTimes(1);
    expect(state.resetSystemTools).toHaveBeenCalledTimes(1);
    expect(state.setHookEnabled).toHaveBeenCalledWith('after-assistant-response', true);
    expect(state.refreshHooks).toHaveBeenCalledTimes(1);
    expect(state.resetHooks).toHaveBeenCalledTimes(1);
    expect(state.clearFeedback).toHaveBeenCalledTimes(1);
  });

  it('renders independent loading, retained errors, unavailable, pending, and retry states', () => {
    const state = createState({
      systemToolsSnapshot: null,
      systemToolsLoading: true,
      hooksSnapshot: null,
      hooksError: 'hooks unavailable',
      systemToolsMutationError: 'tool mutation failed',
      systemToolsMutationRetryAvailable: true,
    });
    render(<SystemToolsView state={state} />);
    expect(screen.getByText('正在读取系统工具权限')).toBeInTheDocument();
    expect(screen.queryByText('系统工具权限暂不可用')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Hooks' }));
    expect(screen.getByText(/hooks unavailable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试 Hooks 读取' }));
    expect(state.refreshHooks).toHaveBeenCalledTimes(1);
  });

  it('supports roving keyboard tabs and resets the local panel on service replacement', () => {
    const view = render(<SystemToolsView state={createState()} />);
    const permissions = screen.getByRole('tab', { name: '工具权限' });
    permissions.focus();
    fireEvent.keyDown(permissions, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Hooks' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Hooks' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Hooks' }), { key: 'Home' });
    expect(screen.getByRole('tab', { name: '工具权限' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('tab', { name: '工具权限' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Hooks' })).toHaveFocus();

    view.rerender(<SystemToolsView state={createState({ viewResetVersion: 1 })} />);
    expect(screen.getByRole('tab', { name: '工具权限' })).toHaveAttribute('aria-selected', 'true');
  });

  it('renders the system tools surface in en-US', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <SystemToolsView state={createState()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('region', { name: 'System tools and Hooks settings' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tool permissions' })).toBeInTheDocument();
    expect(screen.getByText('System tool permissions')).toBeInTheDocument();
    expect(screen.getByText(/session-only mock configuration/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Hooks' }));
    expect(screen.getByText('After assistant response')).toBeInTheDocument();
    // The fixture's authored hook label remains localized source data; only the
    // closed event enum is translated into the active locale.
    expect(screen.getByText('助手响应后')).toBeInTheDocument();
  });
});

function createState(overrides: Partial<SystemToolsState> = {}): SystemToolsState {
  return {
    viewResetVersion: 0,
    systemToolsSnapshot: createSystemToolSettingsFixture(),
    hooksSnapshot: createHookSnapshotFixture(),
    systemToolsLoading: false,
    systemToolsError: null,
    showingRetainedSystemTools: false,
    systemToolsMutationPending: false,
    systemToolsMutationError: null,
    systemToolsMutationRetryAvailable: false,
    hooksLoading: false,
    hooksError: null,
    showingRetainedHooks: false,
    hooksMutationPending: false,
    hooksMutationError: null,
    hooksMutationRetryAvailable: false,
    feedback: null,
    refreshSystemTools: vi.fn().mockResolvedValue(true),
    refreshHooks: vi.fn().mockResolvedValue(true),
    setPermission: vi.fn().mockResolvedValue(true),
    setHookEnabled: vi.fn().mockResolvedValue(true),
    resetSystemTools: vi.fn().mockResolvedValue(true),
    resetHooks: vi.fn().mockResolvedValue(true),
    retrySystemToolsMutation: vi.fn(),
    retryHooksMutation: vi.fn(),
    clearFeedback: vi.fn(),
    cancelVisibleWork: vi.fn(),
    ...overrides,
  };
}
