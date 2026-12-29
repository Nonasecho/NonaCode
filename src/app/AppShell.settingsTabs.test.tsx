import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } from '../mocks/fixtures/chatStreamingFixtures';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import type { HookSnapshot, SystemToolSettingsSnapshot } from '../domain/systemTools';
import { createSystemToolSettingsFixture } from '../mocks/fixtures/systemToolsFixtures';
import { installAppShellTestEnvironment, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · v4 Settings modal tabs (CLI, General, Memory, MCP, Tools & Hooks)', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('lazy-loads v4 Settings tabs, omits retired tabs, remembers the active section, and preserves the Chat draft', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadProviders = vi.spyOn(services.providerModelSettings, 'loadSettings');
    const loadAgents = vi.spyOn(services.agentCatalog, 'loadCatalog');
    const loadStages = vi.spyOn(services.stageWorkflow, 'loadWorkflow');
    const loadPolicy = vi.spyOn(services.executionPolicy, 'loadPolicy');
    const loadCron = vi.spyOn(services.cronTasks, 'load');
    const loadMemory = vi.spyOn(services.memoryBrowser, 'browse');
    const loadMcpHub = vi.spyOn(services.mcpHub, 'browse');
    const loadAppSettings = vi.spyOn(services.appSettings, 'loadSettings');
    const loadAppUpdate = vi.spyOn(services.appUpdates, 'loadUpdate');
    const mutateAppSettings = vi.spyOn(services.appSettings, 'mutateSettings');
    const checkAppUpdate = vi.spyOn(services.appUpdates, 'checkForUpdates');
    const downloadAppUpdate = vi.spyOn(services.appUpdates, 'downloadUpdate');
    render(<AppShell services={services} />);

    const draft = 'draft survives v4 Settings modal navigation';
    const composer = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(composer).toBeEnabled());
    fireEvent.change(composer, { target: { value: draft } });
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    const dialog = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(await within(dialog).findByRole('region', { name: 'Provider 与 Model 设置' })).toBeInTheDocument();
    expect(loadProviders).toHaveBeenCalledTimes(1);
    expect(loadAgents).not.toHaveBeenCalled();
    expect(loadStages).not.toHaveBeenCalled();
    expect(loadPolicy).not.toHaveBeenCalled();
    expect(loadCron).not.toHaveBeenCalled();
    expect(loadMemory).not.toHaveBeenCalled();
    expect(loadMcpHub).not.toHaveBeenCalled();
    expect(loadAppSettings).not.toHaveBeenCalled();
    expect(loadAppUpdate).not.toHaveBeenCalled();

    expect(within(dialog).getByRole('tab', { name: '智能体与 CLI' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).queryByRole('tab', { name: 'Cron 任务' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'Stage 与工作流' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: '执行与协作' })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('tab', { name: '项目记忆' }));
    expect(await within(dialog).findByTestId('memory-browser-view')).toBeInTheDocument();
    await waitFor(() => expect(loadMemory).toHaveBeenCalledTimes(1));

    fireEvent.click(within(dialog).getByRole('tab', { name: 'MCP 服务' }));
    expect(await within(dialog).findByRole('heading', { name: 'MCP Hub' })).toBeInTheDocument();
    await waitFor(() => expect(loadMcpHub).toHaveBeenCalledTimes(1));

    fireEvent.click(within(dialog).getByRole('tab', { name: '通用与外观' }));
    const appSettings = await within(dialog).findByRole('region', { name: '应用设置' });
    expect(await within(appSettings).findByText('Mock Settings Refresh')).toBeInTheDocument();
    expect(loadAppSettings).toHaveBeenCalledTimes(1);
    expect(loadAppUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(within(appSettings).getByRole('radio', { name: /^深色/ }));
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-app-theme', 'dark'));
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(mutateAppSettings).toHaveBeenCalledWith({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
    });
    fireEvent.click(within(appSettings).getByRole('button', { name: '检查更新' }));
    await waitFor(() => expect(checkAppUpdate).toHaveBeenCalledTimes(1));
    const downloadUpdateButton = within(appSettings).getByRole('button', { name: '下载 Mock 更新' });
    await waitFor(() => expect(downloadUpdateButton).toBeEnabled());
    fireEvent.click(downloadUpdateButton);
    await waitFor(() => expect(downloadAppUpdate).toHaveBeenCalledTimes(1));
    expect(await within(appSettings).findByText('更新已准备好')).toBeInTheDocument();

    fireEvent.change(within(appSettings).getByLabelText('语言'), {
      target: { value: 'en-US' },
    });
    await waitFor(() => expect(document.documentElement.lang).toBe('en-US'));
    expect(mutateAppSettings).toHaveBeenCalledWith({
      action: 'set-language',
      language: 'en-US',
      expectedRevision: 2,
    });
    fireEvent.change(within(appSettings).getByLabelText('语言'), {
      target: { value: 'zh-CN' },
    });
    await waitFor(() => expect(document.documentElement.lang).toBe('zh-CN'));

    fireEvent.click(within(dialog).getByRole('button', { name: '完成' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toHaveValue(draft);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    const reopened = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(within(reopened).getByRole('tab', { name: '通用与外观' })).toHaveAttribute('aria-selected', 'true');
    expect(loadAgents).not.toHaveBeenCalled();
    expect(loadStages).not.toHaveBeenCalled();
    expect(loadPolicy).not.toHaveBeenCalled();
    expect(loadCron).not.toHaveBeenCalled();
  });

  it('lazy-loads System Tools and Hooks, preserves canonical policy, and confirms reset', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const loadSystemTools = vi.spyOn(services.systemToolSettings, 'load');
    const loadHooks = vi.spyOn(services.hooks, 'load');
    const setPermission = vi.spyOn(services.systemToolSettings, 'setPermission');
    const confirm = vi.spyOn(services.platform.confirm, 'confirm');
    render(<AppShell services={services} />);

    const draft = 'draft survives System Tools settings navigation';
    const composer = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(composer).toBeEnabled());
    fireEvent.change(composer, { target: { value: draft } });
    expect(loadSystemTools).not.toHaveBeenCalled();
    expect(loadHooks).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    expect(loadSystemTools).not.toHaveBeenCalled();
    expect(loadHooks).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '工具与权限' }));

    let toolsPanel = await screen.findByRole('tabpanel', { name: '工具与权限' });
    let systemToolsView = within(toolsPanel).getByTestId('system-tools-view');
    expect(systemToolsView).toHaveAttribute('data-system-tools-version', 's02');
    const permission = await within(systemToolsView).findByRole('combobox', {
      name: '系统工具权限 文件读取',
    });
    await waitFor(() => expect(loadSystemTools).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(loadHooks).toHaveBeenCalledTimes(1));
    fireEvent.change(permission, { target: { value: 'allow-always' } });
    await waitFor(() => expect(setPermission).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(permission).toHaveValue('allow-always'));

    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toHaveValue(draft);
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    toolsPanel = await screen.findByRole('tabpanel', { name: '工具与权限' });
    systemToolsView = within(toolsPanel).getByTestId('system-tools-view');
    await waitFor(() => expect(loadSystemTools).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(loadHooks).toHaveBeenCalledTimes(2));
    expect(within(systemToolsView).getByRole('combobox', {
      name: '系统工具权限 文件读取',
    })).toHaveValue('allow-always');

    fireEvent.click(within(systemToolsView).getByRole('button', { name: '恢复系统工具默认值' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(systemToolsView).getByRole('combobox', {
      name: '系统工具权限 文件读取',
    })).toHaveValue('ask'));
  });

  it('keeps System Tools and Hooks read failures, retained data, and retries independent', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const originalSystemToolsLoad = services.systemToolSettings.load.bind(services.systemToolSettings);
    services.systemToolSettings.load = vi.fn()
      .mockRejectedValueOnce(new Error('private system-tool read payload'))
      .mockImplementation(originalSystemToolsLoad);
    const hooksLoad = vi.spyOn(services.hooks, 'load');
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '工具与权限' }));
    const toolsPanel = await screen.findByRole('tabpanel', { name: '工具与权限' });
    const systemToolsView = within(toolsPanel).getByTestId('system-tools-view');

    expect(await within(systemToolsView).findByText('无法读取系统工具权限')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('private system-tool read payload');
    fireEvent.click(within(systemToolsView).getByRole('tab', { name: 'Hooks' }));
    expect(await within(systemToolsView).findByRole('checkbox', { name: '启用 助手响应后' })).toBeEnabled();

    fireEvent.click(within(systemToolsView).getByRole('tab', { name: '工具权限' }));
    fireEvent.click(within(systemToolsView).getByRole('button', { name: '重试系统工具读取' }));
    expect(await within(systemToolsView).findByRole('combobox', {
      name: '系统工具权限 文件读取',
    })).toBeEnabled();

    hooksLoad.mockRejectedValueOnce(new Error('private Hook read payload'));
    fireEvent.click(within(systemToolsView).getByRole('tab', { name: 'Hooks' }));
    fireEvent.click(within(systemToolsView).getByRole('button', { name: '刷新 Hooks 配置' }));
    expect(await within(systemToolsView).findByText(/无法读取 Hooks 配置.*保留上次结果/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('private Hook read payload');
    expect(within(systemToolsView).getByRole('checkbox', { name: '启用 助手响应后' })).toBeEnabled();
    fireEvent.click(within(systemToolsView).getByRole('tab', { name: '工具权限' }));
    expect(within(systemToolsView).getByRole('combobox', {
      name: '系统工具权限 文件读取',
    })).toBeEnabled();

    fireEvent.click(within(systemToolsView).getByRole('tab', { name: 'Hooks' }));
    fireEvent.click(within(systemToolsView).getByRole('button', { name: '重试 Hooks 读取' }));
    await waitFor(() => expect(hooksLoad).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(within(systemToolsView).queryByText(/无法读取 Hooks 配置/))
      .not.toBeInTheDocument());
  });

  it('clears System Tools transient state and ignores old-service results after replacement', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const services = createAppServices(config, runtime);
    const replacement = createAppServices(config, runtime);
    const replacementToolsLoad = vi.spyOn(replacement.systemToolSettings, 'load');
    const replacementHooksLoad = vi.spyOn(replacement.hooks, 'load');
    const { rerender } = render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '工具与权限' }));
    const toolsPanel = await screen.findByRole('tabpanel', { name: '工具与权限' });
    const systemToolsView = within(toolsPanel).getByTestId('system-tools-view');
    const permission = await within(systemToolsView).findByRole('combobox', {
      name: '系统工具权限 文件读取',
    });
    services.systemToolSettings.setPermission = vi.fn().mockRejectedValueOnce(new Error('old mutation failure'));
    fireEvent.change(permission, { target: { value: 'deny' } });
    expect(await within(systemToolsView).findByRole('button', { name: '重试系统工具变更' }))
      .toBeInTheDocument();

    let resolveOldTools!: (snapshot: SystemToolSettingsSnapshot) => void;
    let rejectOldHooks!: (cause: Error) => void;
    const oldTools = new Promise<SystemToolSettingsSnapshot>((resolve) => { resolveOldTools = resolve; });
    const oldHooks = new Promise<HookSnapshot>((_, reject) => { rejectOldHooks = reject; });
    services.systemToolSettings.load = vi.fn().mockImplementationOnce(() => oldTools);
    services.hooks.load = vi.fn().mockImplementationOnce(() => oldHooks);
    fireEvent.click(within(systemToolsView).getByRole('button', { name: '刷新系统工具权限' }));
    fireEvent.click(within(systemToolsView).getByRole('tab', { name: 'Hooks' }));
    fireEvent.click(within(systemToolsView).getByRole('button', { name: '刷新 Hooks 配置' }));

    rerender(<AppShell services={{
      ...services,
      systemToolSettings: replacement.systemToolSettings,
      hooks: replacement.hooks,
    }} />);
    await waitFor(() => expect(replacementToolsLoad).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(replacementHooksLoad).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(systemToolsView).getByRole('tab', { name: '工具权限' }))
      .toHaveAttribute('aria-selected', 'true'));
    expect(within(systemToolsView).queryByRole('button', { name: '重试系统工具变更' }))
      .not.toBeInTheDocument();
    expect(await within(systemToolsView).findByText('工具修订 1')).toBeInTheDocument();

    const lateTools = createSystemToolSettingsFixture();
    lateTools.revision = 41;
    await act(async () => {
      resolveOldTools(lateTools);
      rejectOldHooks(new Error('late old Hook failure'));
      await Promise.allSettled([oldTools, oldHooks]);
      await Promise.resolve();
    });
    expect(within(systemToolsView).getByText('工具修订 1')).toBeInTheDocument();
    expect(within(systemToolsView).getByText('Hooks 修订 1')).toBeInTheDocument();
    expect(within(systemToolsView).queryByText(/无法读取/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('late old Hook failure');
  });

  it('does not let S02 policy or Hook changes affect C06, Composer, or the turn queue', async () => {
    const { services } = renderAppShellWithServices();
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const stopResponse = vi.spyOn(services.chatStreaming, 'stopResponse');
    const decideToolCall = vi.spyOn(services.chatToolApproval, 'decideToolCall');
    const queueMutations = [
      vi.spyOn(services.chatTurnQueue, 'enqueue'),
      vi.spyOn(services.chatTurnQueue, 'remove'),
      vi.spyOn(services.chatTurnQueue, 'pause'),
      vi.spyOn(services.chatTurnQueue, 'resume'),
      vi.spyOn(services.chatTurnQueue, 'claimNext'),
      vi.spyOn(services.chatTurnQueue, 'complete'),
      vi.spyOn(services.chatTurnQueue, 'block'),
    ];
    const setPermission = vi.spyOn(services.systemToolSettings, 'setPermission');
    const setHookEnabled = vi.spyOn(services.hooks, 'setEnabled');
    const composer = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(composer).toBeEnabled());
    fireEvent.change(composer, { target: { value: CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByRole('button', {
      name: '批准工具调用 检查工作区状态',
    }, { timeout: 3_000 })).toBeInTheDocument();

    fireEvent.change(composer, { target: { value: 'S02 queued turn remains canonical' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('S02 queued turn remains canonical')).toBeInTheDocument();
    const unsentDraft = 'unsent draft survives S02 settings';
    const currentComposer = screen.getByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(currentComposer).toBeEnabled());
    fireEvent.change(currentComposer, { target: { value: unsentDraft } });
    expect(currentComposer).toHaveValue(unsentDraft);
    const scope = { workspacePath: '/mock/workspace', conversationId: 'conversation-architecture' };
    const queueBefore = await services.chatTurnQueue.list(scope);
    sendMessage.mockClear();
    startResponse.mockClear();
    stopResponse.mockClear();
    decideToolCall.mockClear();
    queueMutations.forEach((spy) => spy.mockClear());

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '工具与权限' }));
    const toolsPanel = await screen.findByRole('tabpanel', { name: '工具与权限' });
    const systemToolsView = within(toolsPanel).getByTestId('system-tools-view');
    const permission = await within(systemToolsView).findByRole('combobox', {
      name: '系统工具权限 文件读取',
    });
    fireEvent.change(permission, { target: { value: 'deny' } });
    await waitFor(() => expect(setPermission).toHaveBeenCalledTimes(1));
    fireEvent.click(within(systemToolsView).getByRole('tab', { name: 'Hooks' }));
    fireEvent.click(await within(systemToolsView).findByRole('checkbox', { name: '启用 助手响应后' }));
    await waitFor(() => expect(setHookEnabled).toHaveBeenCalledTimes(1));

    const queueAfter = await services.chatTurnQueue.list(scope);
    expect(queueAfter).toEqual(queueBefore);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(startResponse).not.toHaveBeenCalled();
    expect(stopResponse).not.toHaveBeenCalled();
    expect(decideToolCall).not.toHaveBeenCalled();
    queueMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(await screen.findByRole('button', {
      name: '批准工具调用 检查工作区状态',
    }, { timeout: 3_000 })).toBeInTheDocument();
    expect(screen.getByText('S02 queued turn remains canonical')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息内容' })).toHaveValue(unsentDraft);
    fireEvent.click(screen.getByRole('button', { name: '停止响应' }));
    await waitFor(() => expect(stopResponse).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    await stopResponse.mock.results[0].value;
  }, 15_000);
});
