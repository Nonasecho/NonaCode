import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } from '../mocks/fixtures/chatStreamingFixtures';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import type { AgentSettingsSnapshot } from '../domain/agentSettings';
import type { StageWorkflowSnapshot } from '../domain/stageWorkflow';
import type { ExecutionPolicySnapshot } from '../domain/executionPolicy';
import type { MessageBusSnapshot } from '../domain/messageBus';
import type { TodoSnapshot } from '../domain/todo';
import type { CronTaskSnapshot } from '../domain/cronTask';
import { createCronTaskFixture } from '../mocks/fixtures/cronTaskFixtures';
import type { HookSnapshot, SystemToolSettingsSnapshot } from '../domain/systemTools';
import { createSystemToolSettingsFixture } from '../mocks/fixtures/systemToolsFixtures';
import { createAgentSettingsSnapshot, createStageWorkflowSnapshot, installAppShellTestEnvironment, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Settings: system tools, cron, agent, stage and A07', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('lazy-loads Settings tabs, remembers the active section, and preserves the Chat draft', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadProviders = vi.spyOn(services.providerModelSettings, 'loadSettings');
    const loadAgents = vi.spyOn(services.agentCatalog, 'loadCatalog');
    const loadStages = vi.spyOn(services.stageWorkflow, 'loadWorkflow');
    const loadPolicy = vi.spyOn(services.executionPolicy, 'loadPolicy');
    const loadMessages = vi.spyOn(services.messageBus, 'loadMessages');
    const loadTodos = vi.spyOn(services.todo, 'loadTodos');
    const loadCron = vi.spyOn(services.cronTasks, 'load');
    const loadAppSettings = vi.spyOn(services.appSettings, 'loadSettings');
    const loadAppUpdate = vi.spyOn(services.appUpdates, 'loadUpdate');
    const mutateAppSettings = vi.spyOn(services.appSettings, 'mutateSettings');
    const checkAppUpdate = vi.spyOn(services.appUpdates, 'checkForUpdates');
    const downloadAppUpdate = vi.spyOn(services.appUpdates, 'downloadUpdate');
    render(<AppShell initialRightDrawerOpen services={services} />);

    const draft = 'draft survives Agent settings navigation';
    const composer = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(composer).toBeEnabled());
    fireEvent.change(composer, { target: { value: draft } });
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    expect(await screen.findByRole('region', { name: 'Provider 与 Model 设置' })).toBeInTheDocument();
    expect(loadProviders).toHaveBeenCalledTimes(1);
    expect(loadAgents).not.toHaveBeenCalled();
    expect(loadStages).not.toHaveBeenCalled();
    expect(loadPolicy).not.toHaveBeenCalled();
    expect(loadMessages).not.toHaveBeenCalled();
    expect(loadTodos).not.toHaveBeenCalled();
    expect(loadCron).not.toHaveBeenCalled();
    expect(loadAppSettings).not.toHaveBeenCalled();
    expect(loadAppUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Provider 与 Model' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));

    expect(await screen.findByRole('region', { name: 'Agent 与委派设置' })).toBeInTheDocument();
    expect(loadAgents).toHaveBeenCalledTimes(1);
    expect(loadStages).not.toHaveBeenCalled();
    expect(loadPolicy).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: '消息内容' })).not.toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    const cronPanel = await screen.findByRole('tabpanel', { name: 'Cron 任务' });
    expect(await within(cronPanel).findByRole('heading', { name: 'Cron 任务' })).toBeInTheDocument();
    expect(within(cronPanel).getByText('Workspace health check')).toBeInTheDocument();
    expect(loadCron).toHaveBeenCalledTimes(1);
    fireEvent.click(within(cronPanel).getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(loadCron).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: '设置' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('tab', { name: '应用' }));
    const appSettings = await screen.findByRole('region', { name: '应用设置' });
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
    fireEvent.change(within(appSettings).getByLabelText('语言'), {
      target: { value: 'en-US' },
    });
    await waitFor(() => expect(document.documentElement.lang).toBe('en-US'));
    expect(mutateAppSettings).toHaveBeenCalledWith({
      action: 'set-language',
      language: 'en-US',
      expectedRevision: 2,
    });
    fireEvent.click(within(appSettings).getByRole('button', { name: '检查更新' }));
    await waitFor(() => expect(checkAppUpdate).toHaveBeenCalledTimes(1));
    const downloadUpdateButton = within(appSettings).getByRole('button', { name: '下载 Mock 更新' });
    await waitFor(() => expect(downloadUpdateButton).toBeEnabled());
    fireEvent.click(downloadUpdateButton);
    await waitFor(() => expect(downloadAppUpdate).toHaveBeenCalledTimes(1));
    expect(await within(appSettings).findByText('更新已准备好')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    expect(await screen.findByRole('region', { name: 'Stage 与工作流设置' })).toBeInTheDocument();
    expect(loadStages).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox', { name: '消息内容' })).not.toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    const executionSettings = await screen.findByRole('region', { name: '执行与协作设置' });
    expect(await within(executionSettings).findByRole('form', {
      name: 'Stage 执行策略表单',
    })).toBeInTheDocument();
    expect(loadPolicy).toHaveBeenCalledTimes(1);
    expect(loadMessages).toHaveBeenCalledTimes(1);
    expect(loadTodos).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox', { name: '消息内容' })).not.toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    await waitFor(() => expect(loadCron).toHaveBeenCalledTimes(3));

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toHaveValue(draft);
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByRole('tabpanel', { name: 'Cron 任务' })).toBeInTheDocument();
    expect(loadStages).toHaveBeenCalledTimes(1);
    expect(loadAgents).toHaveBeenCalledTimes(1);
    expect(loadProviders).toHaveBeenCalledTimes(1);
    expect(loadPolicy).toHaveBeenCalledTimes(1);
    expect(loadMessages).toHaveBeenCalledTimes(1);
    expect(loadTodos).toHaveBeenCalledTimes(1);
    expect(loadAppSettings).toHaveBeenCalledTimes(1);
    expect(loadAppUpdate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(loadCron).toHaveBeenCalledTimes(4));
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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    fireEvent.click(screen.getByRole('tab', { name: '工具与 Hooks' }));

    let toolsPanel = await screen.findByRole('tabpanel', { name: '工具与 Hooks' });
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

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toHaveValue(draft);
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    toolsPanel = await screen.findByRole('tabpanel', { name: '工具与 Hooks' });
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
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '工具与 Hooks' }));
    const toolsPanel = await screen.findByRole('tabpanel', { name: '工具与 Hooks' });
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
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '工具与 Hooks' }));
    const toolsPanel = await screen.findByRole('tabpanel', { name: '工具与 Hooks' });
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

    rerender(<AppShell initialRightDrawerOpen services={{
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
    fireEvent.click(screen.getByRole('tab', { name: '工具与 Hooks' }));
    const toolsPanel = await screen.findByRole('tabpanel', { name: '工具与 Hooks' });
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

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    expect(await screen.findByRole('button', {
      name: '批准工具调用 检查工作区状态',
    }, { timeout: 3_000 })).toBeInTheDocument();
    expect(screen.getByText('S02 queued turn remains canonical')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息内容' })).toHaveValue(unsentDraft);
    fireEvent.click(screen.getByRole('button', { name: '停止响应' }));
    await waitFor(() => expect(stopResponse).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    await stopResponse.mock.results[0].value;
  }, 15_000);

  it('drops late Cron load success and failure after tab and navigation replacement', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    let resolveFirst!: (snapshot: CronTaskSnapshot) => void;
    let rejectSecond!: (reason: Error) => void;
    const first = new Promise<CronTaskSnapshot>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<CronTaskSnapshot>((_, reject) => { rejectSecond = reject; });
    services.cronTasks.load = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    expect(await screen.findByText('正在加载 Cron 任务')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Provider 与 Model' }));
    await act(async () => {
      resolveFirst(createCronTaskFixture());
      await first;
    });
    expect(screen.queryByRole('tabpanel', { name: 'Cron 任务' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    expect(await screen.findByText('正在加载 Cron 任务')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await act(async () => {
      rejectSecond(new Error('late Cron load failure with private prompt'));
      await second.catch(() => undefined);
    });
    expect(screen.queryByText('late Cron load failure with private prompt')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('retains Cron drafts across Settings tabs and clears them on service replacement', async () => {
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices(config, runtime);
    const replacement = createAppServices(config, runtime);
    const replacementLoad = vi.spyOn(replacement.cronTasks, 'load');
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    const cronPanel = await screen.findByRole('tabpanel', { name: 'Cron 任务' });
    fireEvent.click(within(cronPanel).getByRole('button', { name: '新建任务' }));
    const form = within(cronPanel).getByRole('form', { name: '新建 Cron 任务' });
    fireEvent.change(within(form).getByLabelText('任务名称'), { target: { value: 'Draft survives tab switch' } });
    fireEvent.change(within(form).getByLabelText('Bash 脚本'), { target: { value: 'printf private draft' } });

    fireEvent.click(screen.getByRole('tab', { name: 'Provider 与 Model' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    expect(within(screen.getByRole('tabpanel', { name: 'Cron 任务' })).getByDisplayValue('Draft survives tab switch'))
      .toBeInTheDocument();

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, cronTasks: replacement.cronTasks }} />);
    await waitFor(() => expect(replacementLoad).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('form', { name: '新建 Cron 任务' })).not.toBeInTheDocument());
    expect(screen.getByText('Workspace health check')).toBeInTheDocument();
  });

  it('runs Cron CRUD and enablement through Settings without touching unrelated services', async () => {
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices(config, runtime);
    const createCron = vi.spyOn(services.cronTasks, 'create');
    const updateCron = vi.spyOn(services.cronTasks, 'update');
    const enableCron = vi.spyOn(services.cronTasks, 'enable');
    const disableCron = vi.spyOn(services.cronTasks, 'disable');
    const deleteCron = vi.spyOn(services.cronTasks, 'delete');
    const confirm = vi.spyOn(services.platform.confirm, 'confirm');
    const unrelatedMutations = [
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.providerModelSettings, 'mutateSettings'),
      vi.spyOn(services.agentCatalog, 'mutateCatalog'),
      vi.spyOn(services.stageWorkflow, 'mutateWorkflow'),
      vi.spyOn(services.mcpHub, 'install'),
      vi.spyOn(services.skillLibrary, 'setEnablement'),
    ];
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    const cronPanel = await screen.findByRole('tabpanel', { name: 'Cron 任务' });
    fireEvent.click(within(cronPanel).getByRole('button', { name: '新建任务' }));
    const form = within(cronPanel).getByRole('form', { name: '新建 Cron 任务' });
    fireEvent.change(within(form).getByLabelText('任务名称'), { target: { value: 'AppShell Cron task' } });
    fireEvent.click(within(form).getByRole('radio', { name: /Prompt/ }));
    fireEvent.change(within(form).getByLabelText('Prompt'), { target: { value: 'private prompt stays in task state' } });
    fireEvent.click(within(form).getByRole('button', { name: '创建任务' }));
    await waitFor(() => expect(createCron).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('heading', { name: 'AppShell Cron task' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await screen.findByRole('textbox', { name: '消息内容' });
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    const restoredPanel = await screen.findByRole('tabpanel', { name: 'Cron 任务' });
    await waitFor(() => expect(within(restoredPanel).getByRole('heading', { name: 'AppShell Cron task' })).toBeInTheDocument());

    fireEvent.click(within(restoredPanel).getByRole('button', { name: '编辑 Cron 任务' }));
    const editForm = within(restoredPanel).getByRole('form', { name: '编辑 Cron 任务' });
    fireEvent.change(within(editForm).getByLabelText('任务名称'), { target: { value: 'Renamed AppShell Cron task' } });
    fireEvent.click(within(editForm).getByRole('button', { name: '保存更改' }));
    await waitFor(() => expect(updateCron).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('heading', { name: 'Renamed AppShell Cron task' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '启用 Cron 任务' }));
    await waitFor(() => expect(enableCron).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: '停用 Cron 任务' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '停用 Cron 任务' }));
    await waitFor(() => expect(disableCron).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: '启用 Cron 任务' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: '删除 Cron 任务' }));
    await waitFor(() => expect(deleteCron).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('当前 Mock 会话'));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Renamed AppShell Cron task' })).not.toBeInTheDocument());
    for (const mutation of unrelatedMutations) expect(mutation).not.toHaveBeenCalled();
  });

  it('hands a successful Prompt run into the Workbench without starting assistant streaming', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const handoff = vi.spyOn(services.cronRuns, 'handoff');
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Cron 任务' }));
    const cronPanel = await screen.findByRole('tabpanel', { name: 'Cron 任务' });
    fireEvent.click(within(cronPanel).getByRole('button', { name: /Review prompt handoff/ }));
    const handoffButton = await within(cronPanel).findByRole('button', { name: '发送到工作台' });
    await waitFor(() => expect(handoffButton).toBeEnabled());
    fireEvent.click(handoffButton);

    await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(startResponse).not.toHaveBeenCalled();
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toBeInTheDocument();
    expect(sendMessage.mock.calls[0][0].content)
      .toBe('Review the current workspace changes and summarize unresolved risks.');
    await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));
  });

  it('isolates an Agent catalog error from the Provider tab and retries only the Agent read', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadCatalog = services.agentCatalog.loadCatalog.bind(services.agentCatalog);
    const privateFailure = 'instructions=private-instructions label=private-label role=private-role';
    services.agentCatalog.loadCatalog = vi.fn()
      .mockRejectedValueOnce(new Error(privateFailure))
      .mockImplementation(loadCatalog);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    const agentSettings = await screen.findByRole('region', { name: 'Agent 与委派设置' });
    expect(await within(agentSettings).findByRole('alert')).toHaveTextContent('无法读取 Agent 设置');
    expect(document.body.textContent).not.toContain('private-instructions');
    expect(document.body.textContent).not.toContain('private-label');
    expect(document.body.textContent).not.toContain('private-role');
    expect(screen.getByLabelText('关闭通知')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Provider 与 Model' }));
    expect(await screen.findByRole('region', { name: 'Provider 与 Model 设置' })).toBeInTheDocument();
    expect(screen.queryByText(privateFailure)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    expect(await screen.findByRole('form', { name: 'Agent 模板设置表单' })).toBeInTheDocument();
    expect(services.agentCatalog.loadCatalog).toHaveBeenCalledTimes(2);
  });

  it('drops late Agent success and failure after tab and navigation replacement', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    let resolveFirst!: (snapshot: AgentSettingsSnapshot) => void;
    let rejectSecond!: (reason: Error) => void;
    const first = new Promise<AgentSettingsSnapshot>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<AgentSettingsSnapshot>((_, reject) => { rejectSecond = reject; });
    services.agentCatalog.loadCatalog = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    expect(await screen.findByText('正在读取 Agent 设置')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Provider 与 Model' }));
    await act(async () => {
      resolveFirst(createAgentSettingsSnapshot());
      await first;
    });
    expect(screen.queryByRole('region', { name: 'Agent 与委派设置' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    expect(await screen.findByText('正在读取 Agent 设置')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await act(async () => {
      rejectSecond(new Error('late Agent settings failure'));
      await second.catch(() => undefined);
    });
    expect(screen.queryByText('late Agent settings failure')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('retains and explicitly retries a failed Agent mutation', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const mutateCatalog = services.agentCatalog.mutateCatalog.bind(services.agentCatalog);
    const privateFailure = 'agent update failed with instructions=private-instructions label=private-label role=private-role';
    services.agentCatalog.mutateCatalog = vi.fn()
      .mockRejectedValueOnce(new Error(privateFailure))
      .mockImplementation(mutateCatalog);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    await screen.findByRole('form', { name: 'Agent 模板设置表单' });
    const deleteButton = screen.getByRole('button', { name: '删除委派路由 Research handoff' });
    const routeRow = deleteButton.parentElement?.parentElement;
    if (!routeRow) throw new Error('Expected route row');
    fireEvent.click(within(routeRow).getByRole('button', { name: '停用' }));

    const retry = await screen.findByRole('button', { name: '重试变更' });
    expect((await screen.findAllByText('无法保存 Agent 设置')).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain(privateFailure);
    fireEvent.click(retry);
    await waitFor(() => expect(services.agentCatalog.mutateCatalog).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(routeRow).getByRole('button', { name: '启用' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();
  });

  it('keeps a failed delegation summary component-local and resubmits it explicitly', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const summary = 'Keep this summary only in the delegation form.';
    const testDelegation = services.delegation.testDelegation.bind(services.delegation);
    services.delegation.testDelegation = vi.fn()
      .mockRejectedValueOnce(new Error(`delegation test failed with taskSummary=${summary}`))
      .mockImplementation(testDelegation);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    const form = await screen.findByRole('form', { name: '测试模拟委派表单' });
    await waitFor(() => expect(within(form).getByLabelText('委派路由')).toHaveValue('route-research'));
    const input = within(form).getByLabelText('任务摘要');
    fireEvent.change(input, { target: { value: summary } });
    fireEvent.submit(form);

    await waitFor(() => expect(services.delegation.testDelegation).toHaveBeenCalledTimes(1));
    expect((await screen.findAllByText('无法测试 Agent 委派')).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('delegation test failed');
    expect(input).toHaveValue(summary);
    expect(screen.queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();
    fireEvent.submit(form);

    const receipt = await screen.findByRole('status', { name: '模拟委派回执' });
    expect(receipt).toHaveTextContent(summary);
    expect(receipt).toHaveTextContent('未发生');
    expect(services.delegation.testDelegation).toHaveBeenCalledTimes(2);
  });

  it('refreshes Agent Model fallback and restores the retained preference from the shared catalog', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    let providers = await services.providerModelSettings.loadSettings();
    const gptModel = providers.providers
      .find((provider) => provider.id === 'openai')
      ?.models.find((model) => model.id === 'gpt-5-codex');
    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'openai',
      model: { ...gptModel!, enabled: false },
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    await screen.findByRole('form', { name: 'Agent 模板设置表单' });
    fireEvent.click(screen.getByRole('button', { name: /Implementation Specialist/ }));
    expect(await screen.findByText(/首选 Model gpt-5-codex 当前不可用/)).toBeInTheDocument();

    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'openai',
      model: { ...gptModel!, enabled: true },
    });
    fireEvent.click(screen.getByRole('button', { name: '刷新 Agent 设置' }));
    await waitFor(() => expect(screen.queryByText(/首选 Model gpt-5-codex 当前不可用/)).not.toBeInTheDocument());
    expect(screen.getByLabelText('首选 Model')).toHaveValue('gpt-5-codex');
  });

  it('isolates a Stage workflow load failure and retries only the Stage read', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadWorkflow = services.stageWorkflow.loadWorkflow.bind(services.stageWorkflow);
    const loadProviders = vi.spyOn(services.providerModelSettings, 'loadSettings');
    services.stageWorkflow.loadWorkflow = vi.fn()
      .mockRejectedValueOnce(new Error('stage workflow unavailable'))
      .mockImplementation(loadWorkflow);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const stageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    expect(await within(stageSettings).findByRole('alert')).toHaveTextContent('无法读取 Stage 与工作流设置');
    expect(screen.getByLabelText('关闭通知')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Agent 与委派' }));
    expect(await screen.findByRole('region', { name: 'Agent 与委派设置' })).toBeInTheDocument();
    expect(screen.queryByText('stage workflow unavailable')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const restoredStageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    expect(await within(restoredStageSettings).findByRole('form', {
      name: 'Stage 设置表单',
    })).toBeInTheDocument();
    expect(services.stageWorkflow.loadWorkflow).toHaveBeenCalledTimes(2);
    expect(loadProviders).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('stage workflow unavailable')).not.toBeInTheDocument();
  });

  it('retries content-free Stage mutations but keeps authored updates component-local', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const mutateWorkflow = services.stageWorkflow.mutateWorkflow.bind(services.stageWorkflow);
    let failToggle = true;
    let failUpdate = true;
    services.stageWorkflow.mutateWorkflow = vi.fn(async (input) => {
      if (input.action === 'toggle-stage' && failToggle) {
        failToggle = false;
        throw new Error('stage toggle failed');
      }
      if (input.action === 'update-stage' && failUpdate) {
        failUpdate = false;
        throw new Error('stage authored update failed');
      }
      return mutateWorkflow(input);
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const stageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    await within(stageSettings).findByRole('form', { name: 'Stage 设置表单' });

    fireEvent.click(within(stageSettings).getByLabelText('启用'));
    expect(await within(stageSettings).findByRole('button', { name: '重试变更' })).toBeInTheDocument();
    fireEvent.click(within(stageSettings).getByRole('button', { name: '重试变更' }));
    await waitFor(() => expect(within(stageSettings).getByLabelText('启用')).not.toBeChecked());
    expect(within(stageSettings).queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();

    const form = within(stageSettings).getByRole('form', { name: 'Stage 设置表单' });
    const label = within(form).getByLabelText('显示名称');
    await waitFor(() => expect(label).toBeEnabled());
    fireEvent.change(label, { target: { value: 'Architecture design' } });
    fireEvent.submit(form);
    expect((await within(stageSettings).findAllByText(/无法保存 Stage 与工作流设置/)).length).toBeGreaterThan(0);
    expect(label).toHaveValue('Architecture design');
    expect(within(stageSettings).queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();

    fireEvent.submit(form);
    expect(await within(stageSettings).findByRole('button', {
      name: '选择 Stage Architecture design',
    })).toBeInTheDocument();
    expect(services.stageWorkflow.mutateWorkflow).toHaveBeenCalledTimes(4);
  });

  it('retains and explicitly retries a failed Stage restore-defaults operation', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const restoreDefaults = services.stageWorkflow.restoreDefaults.bind(services.stageWorkflow);
    services.stageWorkflow.restoreDefaults = vi.fn()
      .mockRejectedValueOnce(new Error('stage restore failed'))
      .mockImplementation(restoreDefaults);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const stageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    await within(stageSettings).findByRole('form', { name: 'Stage 设置表单' });

    fireEvent.click(within(stageSettings).getByRole('button', { name: '恢复默认' }));
    fireEvent.click(within(stageSettings).getByRole('button', { name: '确认恢复默认' }));
    expect(await within(stageSettings).findByRole('button', { name: '重试变更' })).toBeInTheDocument();
    expect(within(stageSettings).getByRole('alert')).toHaveTextContent('无法保存 Stage 与工作流设置');

    fireEvent.click(within(stageSettings).getByRole('button', { name: '重试变更' }));
    await waitFor(() => expect(services.stageWorkflow.restoreDefaults).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(
      within(stageSettings).queryByRole('button', { name: '重试变更' }),
    ).not.toBeInTheDocument());
    expect(within(stageSettings).queryByText('stage restore failed')).not.toBeInTheDocument();
  });

  it('completes Stage create, edit, reorder, remove, and restore through AppShell', async () => {
    const { services } = renderAppShellWithServices();
    const mutateWorkflow = vi.spyOn(services.stageWorkflow, 'mutateWorkflow');
    const restoreDefaults = vi.spyOn(services.stageWorkflow, 'restoreDefaults');

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const stageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    await within(stageSettings).findByRole('form', { name: 'Stage 设置表单' });

    fireEvent.click(within(stageSettings).getByRole('button', { name: '下移 Stage Design' }));
    await waitFor(() => expect(
      within(stageSettings).getAllByRole('button', { name: /^选择 Stage / })[0],
    ).toHaveAccessibleName('选择 Stage Research'));

    fireEvent.click(within(stageSettings).getByRole('button', { name: '添加 Stage' }));
    const createForm = within(stageSettings).getByRole('form', { name: '添加 Stage 表单' });
    fireEvent.change(within(createForm).getByLabelText('Stage ID'), { target: { value: 'release' } });
    fireEvent.change(within(createForm).getByLabelText('显示名称'), { target: { value: 'Release' } });
    fireEvent.change(within(createForm).getByLabelText('描述'), {
      target: { value: 'Prepare deterministic release evidence.' },
    });
    fireEvent.submit(createForm);
    expect(await within(stageSettings).findByRole('button', { name: '选择 Stage Release' })).toBeInTheDocument();

    const editForm = within(stageSettings).getByRole('form', { name: 'Stage 设置表单' });
    fireEvent.change(within(editForm).getByLabelText('显示名称'), {
      target: { value: 'Release verification' },
    });
    fireEvent.submit(editForm);
    expect(await within(stageSettings).findByRole('button', {
      name: '选择 Stage Release verification',
    })).toBeInTheDocument();

    const deleteStage = within(editForm).getByRole('button', { name: '删除 Stage' });
    await waitFor(() => expect(deleteStage).toBeEnabled());
    fireEvent.click(deleteStage);
    fireEvent.click(await within(editForm).findByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(within(stageSettings).queryByRole('button', {
      name: '选择 Stage Release verification',
    })).not.toBeInTheDocument());

    fireEvent.click(within(stageSettings).getByRole('button', { name: '恢复默认' }));
    fireEvent.click(within(stageSettings).getByRole('button', { name: '确认恢复默认' }));
    await waitFor(() => expect(
      within(stageSettings).getAllByRole('button', { name: /^选择 Stage / })[0],
    ).toHaveAccessibleName('选择 Stage Design'));

    expect(mutateWorkflow.mock.calls.map(([input]) => input.action)).toEqual([
      'reorder-stage',
      'create-stage',
      'update-stage',
      'remove-stage',
    ]);
    expect(restoreDefaults).toHaveBeenCalledTimes(1);
  });

  it('refreshes Stage Model fallback and restores the retained preference without a workflow revision', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    let providers = await services.providerModelSettings.loadSettings();
    const geminiModel = providers.providers
      .find((provider) => provider.id === 'google')
      ?.models.find((model) => model.id === 'gemini-pro');
    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'google',
      model: { ...geminiModel!, enabled: false },
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const stageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    const selectResearch = await within(stageSettings).findByRole('button', {
      name: '选择 Stage Research',
    });
    await waitFor(() => expect(selectResearch).toBeEnabled());
    fireEvent.click(selectResearch);
    expect(await within(stageSettings).findByText(/首选 Model gemini-pro 当前不可用/)).toBeInTheDocument();
    expect(within(stageSettings).getByText(/修订 1/)).toBeInTheDocument();

    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'google',
      model: { ...geminiModel!, enabled: true },
    });
    fireEvent.click(within(stageSettings).getByRole('button', { name: '刷新 Stage 工作流' }));
    await waitFor(() => expect(
      within(stageSettings).queryByText(/首选 Model gemini-pro 当前不可用/),
    ).not.toBeInTheDocument());
    expect(within(stageSettings).getByLabelText('首选 Model')).toHaveValue('gemini-pro');
    expect(within(stageSettings).getByText(/修订 1/)).toBeInTheDocument();
  });

  it('drops late Stage success and failure after tab and navigation replacement', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    let resolveFirst!: (snapshot: StageWorkflowSnapshot) => void;
    let rejectSecond!: (reason: Error) => void;
    const first = new Promise<StageWorkflowSnapshot>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<StageWorkflowSnapshot>((_, reject) => { rejectSecond = reject; });
    services.stageWorkflow.loadWorkflow = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    expect(await screen.findByText('正在读取 Stage 工作流')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Provider 与 Model' }));
    await act(async () => {
      resolveFirst(createStageWorkflowSnapshot('/mock/workspace'));
      await first;
    });
    expect(screen.queryByRole('region', { name: 'Stage 与工作流设置' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    expect(await screen.findByText('正在读取 Stage 工作流')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await act(async () => {
      rejectSecond(new Error('late Stage workflow failure'));
      await second.catch(() => undefined);
    });
    expect(screen.queryByText('late Stage workflow failure')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('clears the old Stage projection and ignores a late read after a workspace switch', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadWorkflow = services.stageWorkflow.loadWorkflow.bind(services.stageWorkflow);
    let defaultReads = 0;
    let resolveDefaultRefresh!: (snapshot: StageWorkflowSnapshot) => void;
    let resolvePosix!: (snapshot: StageWorkflowSnapshot) => void;
    services.stageWorkflow.loadWorkflow = vi.fn((input) => {
      if (input.workspacePath === '/mock/workspace' && defaultReads++ === 0) {
        return loadWorkflow(input);
      }
      if (input.workspacePath === '/mock/workspace') {
        return new Promise<StageWorkflowSnapshot>((resolve) => { resolveDefaultRefresh = resolve; });
      }
      if (input.workspacePath === '/home/user/projects/posix-project') {
        return new Promise<StageWorkflowSnapshot>((resolve) => { resolvePosix = resolve; });
      }
      return loadWorkflow(input);
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const stageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    await within(stageSettings).findByRole('form', { name: 'Stage 设置表单' });
    fireEvent.click(within(stageSettings).getByRole('button', { name: '刷新 Stage 工作流' }));
    await waitFor(() => expect(services.stageWorkflow.loadWorkflow).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    await waitFor(() => expect(services.stageWorkflow.loadWorkflow).toHaveBeenCalledWith({
      workspacePath: '/home/user/projects/posix-project',
    }));
    expect(within(stageSettings).getByText('正在读取 Stage 工作流')).toBeInTheDocument();
    expect(within(stageSettings).queryByRole('button', { name: '选择 Stage Design' })).not.toBeInTheDocument();

    await act(async () => {
      resolveDefaultRefresh(createStageWorkflowSnapshot('/mock/workspace'));
      await Promise.resolve();
    });
    expect(within(stageSettings).getByText('正在读取 Stage 工作流')).toBeInTheDocument();
    expect(within(stageSettings).getByText('工作空间：/home/user/projects/posix-project')).toBeInTheDocument();

    await act(async () => {
      resolvePosix(createStageWorkflowSnapshot('/home/user/projects/posix-project'));
      await Promise.resolve();
    });
    expect(await within(stageSettings).findByRole('button', { name: '选择 Stage Design' })).toBeInTheDocument();
    expect(within(stageSettings).getByText('工作空间：/home/user/projects/posix-project')).toBeInTheDocument();
  });

  it('loads A07 domains independently and retries only a failed Policy read', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadPolicy = services.executionPolicy.loadPolicy.bind(services.executionPolicy);
    services.executionPolicy.loadPolicy = vi.fn()
      .mockRejectedValueOnce(new Error('execution policy unavailable'))
      .mockImplementation(loadPolicy);
    const loadMessages = vi.spyOn(services.messageBus, 'loadMessages');
    const loadTodos = vi.spyOn(services.todo, 'loadTodos');
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    const executionSettings = await screen.findByRole('region', { name: '执行与协作设置' });
    expect(await within(executionSettings).findByRole('alert')).toHaveTextContent(
      '无法读取执行策略，请重试。',
    );
    expect(loadMessages).toHaveBeenCalledTimes(1);
    expect(loadTodos).toHaveBeenCalledTimes(1);

    fireEvent.click(within(executionSettings).getByRole('tab', { name: '消息' }));
    expect(await within(executionSettings).findByText(
      'Collect source-backed evidence for the current policy boundary.',
    )).toBeInTheDocument();
    fireEvent.click(within(executionSettings).getByRole('tab', { name: '策略' }));
    fireEvent.click(within(executionSettings).getByRole('button', { name: '重试' }));
    expect(await within(executionSettings).findByRole('form', {
      name: 'Stage 执行策略表单',
    })).toBeInTheDocument();
    expect(services.executionPolicy.loadPolicy).toHaveBeenCalledTimes(2);
    expect(loadMessages).toHaveBeenCalledTimes(1);
    expect(loadTodos).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('execution policy unavailable')).not.toBeInTheDocument();
  });

  it('routes A07 authored resubmission and content-free retries through AppShell', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const updateStagePolicy = services.executionPolicy.updateStagePolicy.bind(services.executionPolicy);
    const restorePolicyDefaults = services.executionPolicy.restorePolicyDefaults.bind(
      services.executionPolicy,
    );
    const sendMessage = services.messageBus.sendMessage.bind(services.messageBus);
    const mutateTodo = services.todo.mutateTodo.bind(services.todo);
    services.executionPolicy.updateStagePolicy = vi.fn()
      .mockRejectedValueOnce(new Error('authored policy update failed'))
      .mockImplementation(updateStagePolicy);
    services.executionPolicy.restorePolicyDefaults = vi.fn()
      .mockRejectedValueOnce(new Error('policy restore failed'))
      .mockImplementation(restorePolicyDefaults);
    services.messageBus.sendMessage = vi.fn()
      .mockRejectedValueOnce(new Error('message send failed'))
      .mockImplementation(sendMessage);
    let failTodoCreate = true;
    let failTodoStatus = true;
    services.todo.mutateTodo = vi.fn(async (input) => {
      if (input.action === 'create-todo' && failTodoCreate) {
        failTodoCreate = false;
        throw new Error('authored Todo create failed');
      }
      if (input.action === 'set-status' && failTodoStatus) {
        failTodoStatus = false;
        throw new Error('Todo status failed');
      }
      return mutateTodo(input);
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    const executionSettings = await screen.findByRole('region', { name: '执行与协作设置' });
    const policyForm = await within(executionSettings).findByRole('form', {
      name: 'Stage 执行策略表单',
    });
    fireEvent.click(within(policyForm).getByRole('button', { name: '工作树' }));
    fireEvent.change(within(policyForm).getByLabelText('应用策略'), {
      target: { value: 'explicit' },
    });
    const paths = within(policyForm).getByLabelText('允许输出路径（每行一个）');
    fireEvent.change(paths, { target: { value: 'src/**' } });
    fireEvent.submit(policyForm);
    expect((await within(executionSettings).findAllByText(/无法保存执行策略，请重试。/)).length)
      .toBeGreaterThan(0);
    expect(paths).toHaveValue('src/**');
    expect(within(executionSettings).queryByRole('button', { name: '重试恢复' }))
      .not.toBeInTheDocument();
    fireEvent.submit(policyForm);
    await waitFor(() => expect(services.executionPolicy.updateStagePolicy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(executionSettings).getByText(/policy revision 2/))
      .toBeInTheDocument());

    fireEvent.click(within(executionSettings).getByRole('button', { name: '恢复默认' }));
    fireEvent.click(within(executionSettings).getByRole('button', { name: '确认恢复默认' }));
    expect(await within(executionSettings).findByRole('button', { name: '重试恢复' }))
      .toBeInTheDocument();
    fireEvent.click(within(executionSettings).getByRole('button', { name: '重试恢复' }));
    await waitFor(() => expect(services.executionPolicy.restorePolicyDefaults).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(executionSettings).queryByText('policy restore failed'))
      .not.toBeInTheDocument());

    fireEvent.click(within(executionSettings).getByRole('tab', { name: '消息' }));
    const messageForm = within(executionSettings).getByRole('form', {
      name: '发送模拟 Agent 消息',
    });
    const messageBody = within(messageForm).getByLabelText('消息内容');
    fireEvent.change(messageBody, { target: { value: 'AppShell simulated handoff.' } });
    fireEvent.submit(messageForm);
    expect((await within(executionSettings).findAllByText(/无法发送模拟消息，请重试。/)).length)
      .toBeGreaterThan(0);
    expect(messageBody).toHaveValue('AppShell simulated handoff.');
    expect(within(executionSettings).queryByRole('button', { name: /重试/ })).not.toBeInTheDocument();
    fireEvent.submit(messageForm);
    expect(await within(executionSettings).findByText('AppShell simulated handoff.'))
      .toBeInTheDocument();
    await waitFor(() => expect(messageBody).toHaveValue(''));

    fireEvent.click(within(executionSettings).getByRole('tab', { name: 'Todo' }));
    const todoForm = within(executionSettings).getByRole('form', { name: '新建 Todo 表单' });
    const todoTitle = within(todoForm).getByLabelText('标题');
    const todoDescription = within(todoForm).getByLabelText('描述');
    fireEvent.change(todoTitle, { target: { value: 'AppShell coordination Todo' } });
    fireEvent.change(todoDescription, { target: { value: 'Verify retry ownership.' } });
    fireEvent.submit(todoForm);
    expect((await within(executionSettings).findAllByText(/无法更新 Todo，请重试。/)).length)
      .toBeGreaterThan(0);
    expect(todoTitle).toHaveValue('AppShell coordination Todo');
    expect(within(executionSettings).queryByRole('button', { name: '重试变更' }))
      .not.toBeInTheDocument();
    fireEvent.submit(todoForm);
    expect(await within(executionSettings).findByText('AppShell coordination Todo'))
      .toBeInTheDocument();

    const status = within(executionSettings).getByLabelText(
      'Todo AppShell coordination Todo 状态',
    );
    fireEvent.change(status, { target: { value: 'in-progress' } });
    expect(await within(executionSettings).findByRole('button', { name: '重试变更' }))
      .toBeInTheDocument();
    expect(status).toHaveValue('pending');
    fireEvent.click(within(executionSettings).getByRole('button', { name: '重试变更' }));
    await waitFor(() => expect(status).toHaveValue('in-progress'));
    expect(screen.queryByRole('textbox', { name: '消息内容' })).not.toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
  });

  it('drops late A07 Policy success and failure after tab and navigation replacement', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const currentPolicy = await services.executionPolicy.loadPolicy({
      workspacePath: '/mock/workspace',
    });
    let resolveFirst!: (snapshot: ExecutionPolicySnapshot) => void;
    let rejectSecond!: (reason: Error) => void;
    const first = new Promise<ExecutionPolicySnapshot>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<ExecutionPolicySnapshot>((_, reject) => { rejectSecond = reject; });
    services.executionPolicy.loadPolicy = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    expect(await screen.findByText('正在读取执行策略')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Provider 与 Model' }));
    await act(async () => {
      resolveFirst(currentPolicy);
      await first;
    });
    expect(screen.queryByRole('region', { name: '执行与协作设置' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    expect(await screen.findByText('正在读取执行策略')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await act(async () => {
      rejectSecond(new Error('late execution policy failure'));
      await second.catch(() => undefined);
    });
    expect(screen.queryByText('late execution policy failure')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('keeps replacement Message and Todo reads isolated after leaving A07', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadMessages = services.messageBus.loadMessages.bind(services.messageBus);
    const loadTodos = services.todo.loadTodos.bind(services.todo);
    const currentMessages = await loadMessages({ workspacePath: '/mock/workspace' });
    const currentTodos = await loadTodos({ workspacePath: '/mock/workspace' });
    let resolveOldMessages!: (snapshot: MessageBusSnapshot) => void;
    let rejectOldTodos!: (reason: Error) => void;
    let resolveCurrentMessages!: (snapshot: MessageBusSnapshot) => void;
    let resolveCurrentTodos!: (snapshot: TodoSnapshot) => void;
    const oldMessagesRead = new Promise<MessageBusSnapshot>((resolve) => {
      resolveOldMessages = resolve;
    });
    const oldTodosRead = new Promise<TodoSnapshot>((_, reject) => {
      rejectOldTodos = reject;
    });
    const currentMessagesRead = new Promise<MessageBusSnapshot>((resolve) => {
      resolveCurrentMessages = resolve;
    });
    const currentTodosRead = new Promise<TodoSnapshot>((resolve) => {
      resolveCurrentTodos = resolve;
    });
    services.messageBus.loadMessages = vi.fn()
      .mockImplementationOnce(() => oldMessagesRead)
      .mockImplementationOnce(() => currentMessagesRead)
      .mockImplementation(loadMessages);
    services.todo.loadTodos = vi.fn()
      .mockImplementationOnce(() => oldTodosRead)
      .mockImplementationOnce(() => currentTodosRead)
      .mockImplementation(loadTodos);
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    await waitFor(() => {
      expect(services.messageBus.loadMessages).toHaveBeenCalledTimes(1);
      expect(services.todo.loadTodos).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Provider 与 Model' }));
    await act(async () => {
      resolveOldMessages(currentMessages);
      rejectOldTodos(new Error('late Todo read failure'));
      await Promise.all([oldMessagesRead, oldTodosRead.catch(() => undefined)]);
      await Promise.resolve();
    });
    expect(screen.queryByText('late Todo read failure')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    const executionSettings = await screen.findByRole('region', { name: '执行与协作设置' });
    await waitFor(() => {
      expect(services.messageBus.loadMessages).toHaveBeenCalledTimes(2);
      expect(services.todo.loadTodos).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(within(executionSettings).getByRole('tab', { name: '消息' }));
    expect(within(executionSettings).getByText('正在读取模拟消息')).toBeInTheDocument();
    expect(within(executionSettings).queryByText(currentMessages.messages[0].body))
      .not.toBeInTheDocument();
    fireEvent.click(within(executionSettings).getByRole('tab', { name: 'Todo' }));
    expect(within(executionSettings).getByText('正在读取模拟 Todo')).toBeInTheDocument();
    expect(within(executionSettings).queryByText('late Todo read failure')).not.toBeInTheDocument();

    await act(async () => {
      resolveCurrentMessages(currentMessages);
      resolveCurrentTodos(currentTodos);
      await Promise.all([currentMessagesRead, currentTodosRead]);
    });
    fireEvent.click(within(executionSettings).getByRole('tab', { name: '消息' }));
    expect(await within(executionSettings).findByText(currentMessages.messages[0].body))
      .toBeInTheDocument();
    fireEvent.click(within(executionSettings).getByRole('tab', { name: 'Todo' }));
    expect(await within(executionSettings).findByText(currentTodos.items[0].title))
      .toBeInTheDocument();
  });

  it('clears the old A07 projection and ignores a late Policy read after a workspace switch', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadPolicy = services.executionPolicy.loadPolicy.bind(services.executionPolicy);
    const defaultSnapshot = await loadPolicy({ workspacePath: '/mock/workspace' });
    const posixSnapshot = await loadPolicy({ workspacePath: '/home/user/projects/posix-project' });
    let defaultReads = 0;
    let resolveDefaultRefresh!: (snapshot: ExecutionPolicySnapshot) => void;
    let resolvePosix!: (snapshot: ExecutionPolicySnapshot) => void;
    services.executionPolicy.loadPolicy = vi.fn((input) => {
      if (input.workspacePath === '/mock/workspace' && defaultReads++ === 0) {
        return Promise.resolve(defaultSnapshot);
      }
      if (input.workspacePath === '/mock/workspace') {
        return new Promise<ExecutionPolicySnapshot>((resolve) => { resolveDefaultRefresh = resolve; });
      }
      if (input.workspacePath === '/home/user/projects/posix-project') {
        return new Promise<ExecutionPolicySnapshot>((resolve) => { resolvePosix = resolve; });
      }
      return loadPolicy(input);
    });
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: '执行与协作' }));
    const executionSettings = await screen.findByRole('region', { name: '执行与协作设置' });
    await within(executionSettings).findByRole('form', { name: 'Stage 执行策略表单' });
    fireEvent.click(within(executionSettings).getByRole('button', {
      name: '刷新 Stage 执行策略',
    }));
    await waitFor(() => expect(services.executionPolicy.loadPolicy).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    await waitFor(() => expect(services.executionPolicy.loadPolicy).toHaveBeenCalledWith({
      workspacePath: '/home/user/projects/posix-project',
    }));
    expect(within(executionSettings).getByText('正在读取执行策略')).toBeInTheDocument();
    expect(within(executionSettings).queryByRole('form', {
      name: 'Stage 执行策略表单',
    })).not.toBeInTheDocument();

    await act(async () => {
      resolveDefaultRefresh(defaultSnapshot);
      await Promise.resolve();
    });
    expect(within(executionSettings).getByText('正在读取执行策略')).toBeInTheDocument();
    expect(within(executionSettings).getByText(
      '工作空间：/home/user/projects/posix-project',
    )).toBeInTheDocument();

    await act(async () => {
      resolvePosix(posixSnapshot);
      await Promise.resolve();
    });
    expect(await within(executionSettings).findByRole('form', {
      name: 'Stage 执行策略表单',
    })).toBeInTheDocument();
    expect(within(executionSettings).getByText(
      '工作空间：/home/user/projects/posix-project',
    )).toBeInTheDocument();
  });
});
