import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { installAppShellTestEnvironment, renderAppShell } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · MCP', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('navigates to the real MCP Hub and installs without crossing unrelated mutation boundaries', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const install = vi.spyOn(services.mcpHub, 'install');
    const unrelatedMutations = [
      vi.spyOn(services.workspace, 'add'),
      vi.spyOn(services.workspace, 'remove'),
      vi.spyOn(services.workspace, 'setActive'),
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.pipeline, 'mutateLifecycle'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.fileTree, 'create'),
      vi.spyOn(services.workspaceDocument, 'save'),
      vi.spyOn(services.gitReview, 'setViewed'),
      vi.spyOn(services.providerModelSettings, 'mutateSettings'),
      vi.spyOn(services.agentCatalog, 'mutateCatalog'),
      vi.spyOn(services.stageWorkflow, 'mutateWorkflow'),
      vi.spyOn(services.executionPolicy, 'updateStagePolicy'),
      vi.spyOn(services.messageBus, 'sendMessage'),
      vi.spyOn(services.todo, 'mutateTodo'),
      vi.spyOn(services.terminal, 'createSession'),
      vi.spyOn(services.backgroundJobs, 'startJob'),
      vi.spyOn(services.tunnel, 'create'),
      vi.spyOn(services.tunnel, 'stop'),
      vi.spyOn(services.platform.directory, 'pickDirectory'),
      vi.spyOn(services.platform.confirm, 'confirm'),
    ];
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getAllByText('MCP')[0]);
    expect(await screen.findByRole('heading', { name: 'MCP Hub' })).toBeInTheDocument();
    const installButton = await screen.findByRole('button', { name: '安装 Repo Navigator' });
    await waitFor(() => expect(installButton).toBeEnabled());
    fireEvent.click(installButton);

    const repoCard = document.querySelector('[data-mcp-entry-id="repo-navigator"]');
    expect(repoCard).not.toBeNull();
    await waitFor(() => expect(within(repoCard as HTMLElement).getByText('已安装')).toBeInTheDocument());
    expect(install).toHaveBeenCalledOnce();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    expect(screen.getByTestId('skills-workspace')).not.toBeVisible();
  });

  it('prefills a Server from Hub intent, preserves its draft, and clears it on service replacement', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const replacement = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    }, runtime);
    const createServer = vi.spyOn(services.mcpServer, 'create');
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getAllByText('MCP')[0]);
    fireEvent.click(await screen.findByRole('button', { name: '配置 Schema Lens Server' }));

    expect(await screen.findByRole('heading', { name: '新建 MCP Server' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Hub 安装来源' })).toHaveValue('schema-lens');
    expect(createServer).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: /^名称/ }), {
      target: { value: 'Navigation Draft' },
    });

    fireEvent.click(screen.getAllByText('Skills')[0]);
    expect(await screen.findByTestId('skills-library-view')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('MCP')[0]);
    expect(await screen.findByRole('textbox', { name: /^名称/ })).toHaveValue('Navigation Draft');

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, mcpServer: replacement.mcpServer }} />);
    await waitFor(() => {
      expect(screen.queryByDisplayValue('Navigation Draft')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '新建 MCP Server' })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('heading', { name: 'Local Fixture Server' })).toBeInTheDocument();
  });

  it('opens both MCP sections from collapsed sidebar navigation', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: '收起左侧栏' }));
    fireEvent.click(screen.getByRole('button', { name: 'MCP' }));

    expect(await screen.findByRole('heading', { name: 'MCP Hub' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Servers' }));
    expect(await screen.findByRole('heading', { name: 'MCP Servers' })).toBeInTheDocument();
  });

  it('runs Server lifecycle, checks, and tool discovery without mutating Chat execution state', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const enable = vi.spyOn(services.mcpServer, 'enable');
    const testConnection = vi.spyOn(services.mcpServer, 'testConnection');
    const diagnose = vi.spyOn(services.mcpServer, 'diagnose');
    const listTools = vi.spyOn(services.mcpServer, 'listTools');
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getAllByText('MCP')[0]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Servers' }));
    expect(await screen.findByRole('heading', { name: 'Local Fixture Server' })).toBeInTheDocument();

    const chatMutations = [
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.chatStreaming, 'startResponse'),
      vi.spyOn(services.chatStreaming, 'stopResponse'),
      vi.spyOn(services.chatStreaming, 'retryResponse'),
      vi.spyOn(services.chatToolApproval, 'decideToolCall'),
      vi.spyOn(services.chatTurnQueue, 'enqueue'),
      vi.spyOn(services.chatTurnQueue, 'remove'),
      vi.spyOn(services.chatTurnQueue, 'pause'),
      vi.spyOn(services.chatTurnQueue, 'resume'),
      vi.spyOn(services.chatTurnQueue, 'claimNext'),
      vi.spyOn(services.chatTurnQueue, 'complete'),
      vi.spyOn(services.chatTurnQueue, 'block'),
    ];

    const enableButton = screen.getByRole('button', { name: '启用' });
    await waitFor(() => expect(enableButton).toBeEnabled());
    fireEvent.click(enableButton);
    await waitFor(() => expect(enable).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: '停用' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Knowledge Stream Fixture/ }));
    expect(await screen.findByRole('heading', { name: 'Knowledge Stream Fixture' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '测试与诊断' }));

    const testButton = screen.getByRole('button', { name: '测试连接' });
    fireEvent.click(testButton);
    await waitFor(() => expect(testConnection).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(testButton).toBeEnabled());

    const diagnoseButton = screen.getByRole('button', { name: '运行诊断' });
    fireEvent.click(diagnoseButton);
    await waitFor(() => expect(diagnose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(diagnoseButton).toBeEnabled());

    fireEvent.click(screen.getByRole('tab', { name: '工具' }));
    const loadToolsButton = screen.getByRole('button', { name: '加载 Tools' });
    fireEvent.click(loadToolsButton);
    await waitFor(() => expect(listTools).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('repository.inspect')).toBeInTheDocument();
    expect(screen.getByText('schema.compare')).toBeInTheDocument();
    chatMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('restores MCP session state after navigation and clears it when the service is replaced', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const replacement = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    }, runtime);
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getAllByText('MCP')[0]);
    const installButton = await screen.findByRole('button', { name: '安装 Repo Navigator' });
    await waitFor(() => expect(installButton).toBeEnabled());
    fireEvent.click(installButton);
    const repoCard = document.querySelector('[data-mcp-entry-id="repo-navigator"]');
    expect(repoCard).not.toBeNull();
    await waitFor(() => expect(within(repoCard as HTMLElement).getByText('已安装')).toBeInTheDocument());

    const search = screen.getByRole('searchbox', { name: '搜索 MCP 连接器' });
    fireEvent.change(search, { target: { value: 'repo' } });
    fireEvent.submit(screen.getByRole('search'));
    await waitFor(() => expect(screen.getByText('显示 1 个连接器')).toBeInTheDocument());

    fireEvent.click(screen.getAllByText('Skills')[0]);
    expect(await screen.findByTestId('skills-library-view')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('MCP')[0]);
    expect(await screen.findByRole('searchbox', { name: '搜索 MCP 连接器' })).toHaveValue('repo');
    expect(within(document.querySelector('[data-mcp-entry-id="repo-navigator"]') as HTMLElement)
      .getByText('已安装')).toBeInTheDocument();

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, mcpHub: replacement.mcpHub }} />);
    await waitFor(() => {
      expect(screen.getByRole('searchbox', { name: '搜索 MCP 连接器' })).toHaveValue('');
      expect(screen.getByRole('button', { name: '安装 Repo Navigator' })).toBeEnabled();
    });
    expect(await screen.findByText('Task Weaver')).toBeInTheDocument();
  });

  it('honors Server delete confirmation without mutating unrelated domains', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const confirm = vi.spyOn(services.platform.confirm, 'confirm')
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const deleteServer = vi.spyOn(services.mcpServer, 'delete');
    const unrelatedMutations = [
      vi.spyOn(services.mcpHub, 'install'),
      vi.spyOn(services.workspace, 'add'),
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.workspaceDocument, 'save'),
      vi.spyOn(services.providerModelSettings, 'mutateSettings'),
      vi.spyOn(services.terminal, 'createSession'),
      vi.spyOn(services.tunnel, 'create'),
    ];
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getAllByText('MCP')[0]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Servers' }));
    const deleteButton = await screen.findByRole('button', { name: '删除' });
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(deleteServer).not.toHaveBeenCalled();
    await waitFor(() => expect(deleteButton).toBeEnabled());

    fireEvent.click(deleteButton);
    await waitFor(() => expect(deleteServer).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('MCP Server 已删除。')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Local Fixture Server' })).not.toBeInTheDocument();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });
});
