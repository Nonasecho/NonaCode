import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mcpHubCapabilities, mcpHubTauriCapabilities, type McpHubBrowseResult } from '../../domain/mcpHub';
import { createMcpHubFixture } from '../../mocks/fixtures/mcpHubFixtures';
import { I18nProvider } from '../../i18n';
import type { McpHubState } from './useMcpHubState';
import { McpHubView } from './McpHubView';

function browseResult(overrides: Partial<McpHubBrowseResult> = {}): McpHubBrowseResult {
  const fixture = createMcpHubFixture();
  return {
    revision: fixture.revision,
    capabilities: { ...mcpHubCapabilities },
    categories: fixture.categories,
    entries: fixture.entries,
    normalizedQuery: '',
    categoryId: null,
    total: fixture.entries.length,
    hasMore: false,
    nextCursor: null,
    ...overrides,
  };
}

function state(overrides: Partial<McpHubState> = {}): McpHubState {
  return {
    draftQuery: '',
    committedQuery: '',
    selectedCategoryId: null,
    result: browseResult(),
    loading: false,
    error: null,
    showingRetainedData: false,
    installingEntryId: null,
    installError: null,
    installRetryEntryId: null,
    successMessage: null,
    setDraftQuery: vi.fn(),
    submitSearch: vi.fn().mockResolvedValue(true),
    clearSearch: vi.fn().mockResolvedValue(true),
    selectCategory: vi.fn().mockResolvedValue(true),
    refresh: vi.fn().mockResolvedValue(true),
    install: vi.fn().mockResolvedValue(true),
    retryInstall: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

describe('McpHubView', () => {
  it('renders the original catalog, approved fields, filters, and legal actions', () => {
    const current = state();
    const onConfigureServer = vi.fn();
    render(<McpHubView state={current} onConfigureServer={onConfigureServer} />);
    expect(screen.getByRole('heading', { name: 'MCP Hub' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜索 MCP 连接器' })).toHaveAttribute('maxlength', '200');
    expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '开发工具' })).toBeInTheDocument();
    expect(screen.getByText('Nona Labs', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('repository · symbols · navigation')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '安装 Repo Navigator' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '安装 Schema Lens' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '配置 Schema Lens Server' }));
    expect(onConfigureServer).toHaveBeenCalledWith('schema-lens');
    expect(screen.queryByRole('button', { name: /配置 Repo Navigator Server/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-hub-scroll-pane')).toHaveClass('overflow-x-hidden');
  });

  it('routes search, clear, category, refresh, and install through typed callbacks', () => {
    const current = state({ draftQuery: 'repo', committedQuery: 'repo' });
    render(<McpHubView state={current} />);
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索 MCP 连接器' }), { target: { value: 'schema' } });
    expect(current.setDraftQuery).toHaveBeenCalledWith('schema');
    fireEvent.submit(screen.getByRole('search'));
    expect(current.submitSearch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '清除' }));
    expect(current.clearSearch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '监控与诊断' }));
    expect(current.selectCategory).toHaveBeenCalledWith('observability');
    fireEvent.click(screen.getByRole('button', { name: '刷新 MCP Hub 目录' }));
    expect(current.refresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '安装 Repo Navigator' }));
    expect(current.install).toHaveBeenCalledWith('repo-navigator');
  });

  it('distinguishes initial loading, no-data error, retained-data error, empty catalog, and no result', () => {
    const view = render(<McpHubView state={state({ result: null, loading: true })} />);
    expect(screen.getByText('正在读取 MCP Hub 目录')).toBeInTheDocument();

    view.rerender(<McpHubView state={state({ result: null, error: 'load failed' })} />);
    expect(screen.getByText('MCP Hub 目录暂不可用')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试加载目录' }));

    const retained = state({ error: 'refresh failed', showingRetainedData: true });
    view.rerender(<McpHubView state={retained} />);
    expect(screen.getByRole('alert')).toHaveTextContent('正在显示上次成功结果');
    fireEvent.click(screen.getByRole('button', { name: '重试目录请求' }));
    expect(retained.refresh).toHaveBeenCalled();

    view.rerender(<McpHubView state={state({
      result: browseResult({ categories: [], entries: [], total: 0 }),
    })} />);
    expect(screen.getByText('MCP Hub 目录为空')).toBeInTheDocument();

    const noResult = state({
      draftQuery: 'missing',
      committedQuery: 'missing',
      result: browseResult({ entries: [], total: 0, normalizedQuery: 'missing' }),
    });
    view.rerender(<McpHubView state={noResult} />);
    expect(screen.getByText('没有匹配的连接器')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
    expect(noResult.clearSearch).toHaveBeenCalled();
  });

  it('renders pending, success, failure retry, and global installation lock', () => {
    const result = browseResult({
      entries: browseResult().entries.map((entry) => entry.id === 'repo-navigator'
        ? { ...entry, installationStatus: 'installing' as const }
        : entry),
    });
    const current = state({
      result,
      installingEntryId: 'repo-navigator',
      installError: 'install failed',
      installRetryEntryId: 'repo-navigator',
      successMessage: '已安装 Repo Navigator',
    });
    render(<McpHubView state={current} />);
    expect(screen.getAllByText('正在安装').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('status').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('已安装 Repo Navigator')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('install failed');
    expect(screen.getByRole('button', { name: '重试安装' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '安装 Task Weaver' })).toBeDisabled();
  });

  it('keeps long dynamic content inside wrapping containers', () => {
    const base = browseResult();
    const longName = 'Very long connector name '.repeat(12).trim();
    const longSummary = 'Long deterministic summary '.repeat(20).trim();
    render(<McpHubView state={state({
      result: {
        ...base,
        entries: [{ ...base.entries[0], name: longName, summary: longSummary }],
        total: 1,
      },
    })} />);
    expect(screen.getByText(longName)).toHaveClass('break-words');
    expect(screen.getByText(longSummary)).toHaveClass('break-words');
  });

  it('reports the effective implementation through capability-driven copy', () => {
    const mockView = render(<McpHubView state={state()} />);
    expect(screen.getByText('Mock 场景')).toBeInTheDocument();
    expect(screen.getByText('Mock 目录')).toBeInTheDocument();
    expect(screen.getByText('仅当前会话')).toBeInTheDocument();
    expect(screen.getByText(/浏览并模拟安装 MCP 连接器/)).toBeInTheDocument();
    mockView.unmount();

    render(<McpHubView state={state({
      result: browseResult({ capabilities: { ...mcpHubTauriCapabilities } }),
    })} />);
    expect(screen.getByText('Tauri 后端')).toBeInTheDocument();
    expect(screen.getByText('持久化目录')).toBeInTheDocument();
    expect(screen.getByText('跨会话持久化')).toBeInTheDocument();
    expect(screen.getByText(/跨会话保留/)).toBeInTheDocument();
    expect(screen.queryByText('仅当前会话')).not.toBeInTheDocument();
  });

  it('renders the MCP Hub surface in en-US while preserving connector data', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <McpHubView state={state()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('region', { name: 'MCP Hub' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'MCP Hub' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh MCP Hub catalog' })).toBeEnabled();
    expect(screen.getByRole('searchbox', { name: 'Search MCP connectors' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'MCP Hub categories' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Install Repo Navigator' })).toBeEnabled();
    expect(screen.getByText('Nona Labs', { exact: false })).toBeInTheDocument();
  });
});
