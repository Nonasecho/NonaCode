import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { McpServerToolsResult } from '../../domain/mcpServer';
import { createMcpHubFixture } from '../../mocks/fixtures/mcpHubFixtures';
import {
  createEmptyMcpServerFixture,
  createMcpServerFixture,
} from '../../mocks/fixtures/mcpServerFixtures';
import { I18nProvider } from '../../i18n';
import type { McpServerState } from './useMcpServerState';
import { McpServerManagementView } from './McpServerManagementView';

describe('McpServerManagementView', () => {
  it('renders deterministic inventory, status-only configuration, and legal lifecycle controls', () => {
    render(<McpServerManagementView state={serverState()} />);
    expect(screen.getByRole('heading', { name: 'MCP Servers' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Local Fixture Server/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Local Fixture Server' })).toBeInTheDocument();
    expect(screen.getByText('NONA_PROFILE')).toBeInTheDocument();
    expect(screen.getByText('需要处理', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /Environment 值/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '编辑' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '启用' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '停用' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重启' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除' })).toBeEnabled();
  });

  it('authors all three transports and retains transient values after rejected submission', async () => {
    const current = serverState({ createServer: vi.fn().mockResolvedValue(false) });
    render(<McpServerManagementView state={current} />);
    fireEvent.click(screen.getByRole('button', { name: '新建 Server' }));
    expect(screen.getByRole('heading', { name: '新建 MCP Server' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^名称/ })).toHaveFocus();

    const transientValue = 'v'.repeat(18);
    fireEvent.change(screen.getByRole('textbox', { name: /^名称/ }), { target: { value: 'Authored stdio Server' } });
    fireEvent.change(screen.getByRole('textbox', { name: /^命令/ }), { target: { value: 'fixture-command' } });
    fireEvent.change(screen.getByRole('textbox', { name: '参数（每行一个）' }), { target: { value: 'serve\n--mock' } });
    fireEvent.click(screen.getByRole('button', { name: '添加条目' }));
    fireEvent.change(screen.getByRole('textbox', { name: '环境变量 名称' }), { target: { value: 'NONA_TOKEN' } });
    fireEvent.change(screen.getByLabelText('环境变量 值'), { target: { value: transientValue } });
    fireEvent.click(screen.getByRole('button', { name: '创建 Server' }));
    await waitFor(() => expect(current.createServer).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Authored stdio Server',
      transport: expect.objectContaining({
        kind: 'stdio',
        command: 'fixture-command',
        arguments: ['serve', '--mock'],
        environment: [{ name: 'NONA_TOKEN', action: 'set', value: transientValue }],
      }),
    })));
    expect(screen.getByLabelText('环境变量 值')).toHaveValue(transientValue);

    fireEvent.click(screen.getByRole('radio', { name: 'Streamable HTTP' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^URL/ }), { target: { value: 'https://authored.invalid/mcp' } });
    fireEvent.click(screen.getByRole('button', { name: '添加条目' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Header 名称' }), { target: { value: 'Authorization' } });
    fireEvent.change(screen.getByLabelText('Header 值'), { target: { value: transientValue } });
    fireEvent.click(screen.getByRole('button', { name: '创建 Server' }));
    await waitFor(() => expect(current.createServer).toHaveBeenLastCalledWith(expect.objectContaining({
      transport: expect.objectContaining({
        kind: 'streamable-http',
        url: 'https://authored.invalid/mcp',
        headers: [{ name: 'Authorization', action: 'set', value: transientValue }],
      }),
    })));

    fireEvent.click(screen.getByRole('radio', { name: 'Legacy SSE' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^URL/ }), { target: { value: 'https://authored.invalid/events' } });
    fireEvent.click(screen.getByRole('button', { name: '创建 Server' }));
    await waitFor(() => expect(current.createServer).toHaveBeenLastCalledWith(expect.objectContaining({
      transport: expect.objectContaining({ kind: 'sse', url: 'https://authored.invalid/events' }),
    })));
  });

  it('clears accepted sensitive drafts and supports Escape cancellation', async () => {
    const transientValue = 's'.repeat(18);
    const current = serverState({ createServer: vi.fn().mockResolvedValue(true) });
    render(<McpServerManagementView state={current} />);
    fireEvent.click(screen.getByRole('button', { name: '新建 Server' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^名称/ }), { target: { value: 'Accepted Server' } });
    fireEvent.change(screen.getByRole('textbox', { name: /^命令/ }), { target: { value: 'accepted-command' } });
    fireEvent.click(screen.getByRole('button', { name: '添加条目' }));
    fireEvent.change(screen.getByRole('textbox', { name: '环境变量 名称' }), { target: { value: 'NONA_TOKEN' } });
    fireEvent.change(screen.getByLabelText('环境变量 值'), { target: { value: transientValue } });
    fireEvent.click(screen.getByRole('button', { name: '创建 Server' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: '新建 MCP Server' })).not.toBeInTheDocument());
    expect(document.body).not.toHaveTextContent(transientValue);

    fireEvent.click(screen.getByRole('button', { name: '新建 Server' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: /^名称/ }), { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: '新建 MCP Server' })).not.toBeInTheDocument();
  });

  it('projects existing configured values as keep, changed values as set, and retains edit drafts on failure', async () => {
    const updateServer = vi.fn().mockResolvedValue(false);
    const current = serverState({ updateServer });
    render(<McpServerManagementView state={current} />);
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(screen.getByRole('heading', { name: '编辑 MCP Server' })).toBeInTheDocument();
    const valueInputs = screen.getAllByLabelText('环境变量 值');
    expect(valueInputs).toHaveLength(2);
    expect(valueInputs[0]).toHaveAttribute('placeholder', '留空以保持当前值');
    expect(valueInputs[1]).toHaveAttribute('placeholder', '输入值');
    expect(valueInputs[1]).toBeRequired();
    const replacement = 'r'.repeat(18);
    const repairedValue = 'n'.repeat(18);
    fireEvent.change(valueInputs[0], { target: { value: replacement } });
    fireEvent.change(valueInputs[1], { target: { value: repairedValue } });
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(updateServer).toHaveBeenCalledWith('local-fixture', expect.objectContaining({
      transport: expect.objectContaining({
        kind: 'stdio',
        environment: [
          { name: 'NONA_PROFILE', action: 'set', value: replacement },
          { name: 'NONA_CACHE_MODE', action: 'set', value: repairedValue },
        ],
      }),
    })));
    expect(screen.getAllByLabelText('环境变量 值')[0]).toHaveValue(replacement);
  });

  it('routes lifecycle, retry, checks, diagnostics, and retained tools through typed callbacks', () => {
    const snapshot = fixture().snapshot;
    const running = snapshot.servers.find((server) => server.id === 'knowledge-stream')!;
    const tools = toolsResult();
    const current = serverState({
      snapshot,
      selectedServerId: running.id,
      selectedServer: running,
      targetOperations: {
        [running.id]: {
          pendingAction: null,
          failedAction: 'restart',
          error: 'restart failed',
          retryAvailable: true,
        },
      },
      tools: { result: tools, loading: false, error: 'tools refresh failed', stale: true },
    });
    render(<McpServerManagementView state={current} />);
    expect(screen.getByRole('button', { name: '编辑' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '启用' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '停用' }));
    expect(current.disableServer).toHaveBeenCalledWith(running.id);
    fireEvent.click(screen.getByRole('button', { name: '重启' }));
    expect(current.restartServer).toHaveBeenCalledWith(running.id);
    fireEvent.click(screen.getByRole('button', { name: '重试重启' }));
    expect(current.retryServerOperation).toHaveBeenCalledWith(running.id);

    const overviewTab = screen.getByRole('tab', { name: '概览' });
    expect(overviewTab).toHaveAttribute('aria-controls', 'mcp-server-detail-panel-overview');
    for (const tab of screen.getAllByRole('tab')) {
      expect(document.getElementById(tab.getAttribute('aria-controls')!)).not.toBeNull();
    }
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      'mcp-server-detail-tab-overview',
    );
    overviewTab.focus();
    fireEvent.keyDown(overviewTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: '测试与诊断' })).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      'mcp-server-detail-tab-checks',
    );
    expect(screen.getByText(running.lastTest!.summary)).toBeInTheDocument();
    expect(screen.getByText(running.lastDiagnostics!.checks[0].detail)).toHaveClass('break-words');
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
    expect(current.testConnection).toHaveBeenCalledWith(running.id);
    fireEvent.click(screen.getByRole('button', { name: '运行诊断' }));
    expect(current.runDiagnostics).toHaveBeenCalledWith(running.id);

    fireEvent.click(screen.getByRole('tab', { name: '工具' }));
    expect(screen.getByText('repository.inspect')).toBeInTheDocument();
    expect(screen.getByText('schema.compare')).toBeInTheDocument();
    expect(screen.getByText(/Tool 定义刷新失败/).closest('[role="alert"]'))
      .toHaveTextContent('正在保留上次结果');
    expect(screen.getByText('当前定义对应较早的 Server revision。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试 tools/list' }));
    expect(current.retryTools).toHaveBeenCalledTimes(1);
  });

  it('opens a source-prefilled create form, consumes intent, and clears drafts only on reset version', async () => {
    const snapshot = fixture().snapshot;
    const source = snapshot.installedSources[0];
    const consumeSourceIntent = vi.fn();
    const current = serverState({
      snapshot,
      sourceIntent: { sourceEntryId: source.id, version: 7 },
      consumeSourceIntent,
    });
    const view = render(<McpServerManagementView state={current} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: '新建 MCP Server' })).toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Hub 安装来源' })).toHaveValue(source.id);
    expect(consumeSourceIntent).toHaveBeenCalledWith(7);
    fireEvent.change(screen.getByRole('textbox', { name: /^名称/ }), { target: { value: 'Preserved Draft' } });

    view.rerender(<McpServerManagementView state={{ ...current, sourceIntent: null }} />);
    expect(screen.getByRole('textbox', { name: /^名称/ })).toHaveValue('Preserved Draft');
    view.rerender(<McpServerManagementView state={{ ...current, sourceIntent: null, draftResetVersion: 1 }} />);
    await waitFor(() => expect(screen.queryByRole('heading', { name: '新建 MCP Server' })).not.toBeInTheDocument());
  });

  it('covers loading, no-data error, empty inventory, and long wrapping content', () => {
    const view = render(<McpServerManagementView state={serverState({ snapshot: null, selectedServerId: null, selectedServer: null, loading: true })} />);
    expect(screen.getByText('正在读取 MCP Servers')).toBeInTheDocument();

    view.rerender(<McpServerManagementView state={serverState({
      snapshot: null,
      selectedServerId: null,
      selectedServer: null,
      loadError: 'load failed',
    })} />);
    expect(screen.getByText('MCP Server 列表暂不可用')).toBeInTheDocument();

    const empty = createEmptyMcpServerFixture(installedSources()).snapshot;
    view.rerender(<McpServerManagementView state={serverState({
      snapshot: empty,
      selectedServerId: null,
      selectedServer: null,
    })} />);
    expect(screen.getByText('还没有 MCP Server')).toBeInTheDocument();

    const snapshot = fixture().snapshot;
    const longDescription = 'Long deterministic Server description '.repeat(20).trim();
    const longServer = { ...snapshot.servers[0], description: longDescription };
    const longSnapshot = { ...snapshot, servers: [longServer, ...snapshot.servers.slice(1)] };
    view.rerender(<McpServerManagementView state={serverState({
      snapshot: longSnapshot,
      selectedServerId: longServer.id,
      selectedServer: longServer,
    })} />);
    expect(screen.getByText(longDescription)).toHaveClass('break-words');
  });

  it('renders the MCP Server surface in en-US while preserving server data', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <McpServerManagementView state={serverState()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('region', { name: 'MCP Server management' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'MCP Servers' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh MCP Server list' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'New Server' })).toBeEnabled();
    expect(screen.getByRole('complementary', { name: 'MCP Server list' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Local Fixture Server' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tests and diagnostics' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tools' })).toBeInTheDocument();
  });
});

function serverState(overrides: Partial<McpServerState> = {}): McpServerState {
  const snapshot = overrides.snapshot === undefined ? fixture().snapshot : overrides.snapshot;
  const selectedServerId = overrides.selectedServerId === undefined
    ? snapshot?.servers[0]?.id ?? null
    : overrides.selectedServerId;
  const selectedServer = overrides.selectedServer === undefined
    ? snapshot?.servers.find((server) => server.id === selectedServerId) ?? null
    : overrides.selectedServer;
  return {
    loading: false,
    loadError: null,
    showingRetainedData: false,
    createPending: false,
    createError: null,
    confirmingDeleteServerId: null,
    targetOperations: {},
    tools: { result: null, loading: false, error: null, stale: false },
    successMessage: null,
    sourceIntent: null,
    draftResetVersion: 0,
    refresh: vi.fn().mockResolvedValue(true),
    selectServer: vi.fn().mockReturnValue(true),
    createServer: vi.fn().mockResolvedValue(true),
    updateServer: vi.fn().mockResolvedValue(true),
    deleteServer: vi.fn().mockResolvedValue(true),
    enableServer: vi.fn().mockResolvedValue(true),
    disableServer: vi.fn().mockResolvedValue(true),
    restartServer: vi.fn().mockResolvedValue(true),
    testConnection: vi.fn().mockResolvedValue(true),
    runDiagnostics: vi.fn().mockResolvedValue(true),
    listTools: vi.fn().mockResolvedValue(true),
    retryServerOperation: vi.fn().mockResolvedValue(true),
    retryTools: vi.fn().mockResolvedValue(true),
    requestCreateForSource: vi.fn().mockReturnValue(true),
    consumeSourceIntent: vi.fn(),
    clearCreateError: vi.fn(),
    clearServerError: vi.fn(),
    clearSuccessMessage: vi.fn(),
    ...overrides,
    snapshot,
    selectedServerId,
    selectedServer,
  };
}

function fixture() {
  return createMcpServerFixture(installedSources());
}

function installedSources() {
  return createMcpHubFixture().entries
    .filter((entry) => entry.installationStatus === 'installed' && entry.installedAt !== null)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      publisher: entry.publisher,
      installedAt: entry.installedAt as string,
    }));
}

function toolsResult(): McpServerToolsResult {
  const current = fixture();
  const server = current.snapshot.servers.find((candidate) => candidate.id === 'knowledge-stream')!;
  const catalog = current.toolCatalogs.find((candidate) => candidate.serverId === server.id)!;
  return {
    action: 'list-tools',
    serverId: server.id,
    serverRevision: server.revision,
    toolsRevision: catalog.toolsRevision,
    tools: catalog.tools,
    total: catalog.tools.length,
    hasMore: false,
    nextCursor: null,
  };
}
