import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { installAppShellTestEnvironment } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Memory', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('mounts the workspace Memory browser, preserves navigation state, and resets scope and service', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const services = createAppServices(config, runtime);
    const replacement = createAppServices(config, runtime);
    const browse = vi.spyOn(services.memoryBrowser, 'browse');
    const read = vi.spyOn(services.memoryBrowser, 'read');
    const createMemory = vi.spyOn(services.memoryMutation, 'create');
    const replacementBrowse = vi.spyOn(replacement.memoryBrowser, 'browse');
    const unrelatedMutations = [
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.workspaceDocument, 'save'),
      vi.spyOn(services.mcpHub, 'install'),
      vi.spyOn(services.skillLibrary, 'setEnablement'),
    ];
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Memory' }));
    const memoryWorkspace = screen.getByTestId('memory-workspace-view');
    const browseTab = within(memoryWorkspace).getByRole('tab', { name: '浏览' });
    const organizerTab = within(memoryWorkspace).getByRole('tab', { name: 'Organizer' });
    expect(within(memoryWorkspace).getByRole('tablist', { name: 'Memory 工作区' })).toBeInTheDocument();
    expect(browseTab).toHaveAttribute('aria-selected', 'true');
    expect(browseTab).toHaveAttribute('aria-controls', 'memory-browse-panel');
    expect(organizerTab).toHaveAttribute('aria-selected', 'false');
    expect(within(memoryWorkspace).getByRole('tabpanel', { name: '浏览' })).not.toHaveAttribute('hidden');
    expect(memoryWorkspace.querySelector('#memory-organizer-panel')).toHaveAttribute('hidden');
    fireEvent.keyDown(browseTab, { key: 'ArrowRight' });
    expect(organizerTab).toHaveFocus();
    expect(organizerTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(organizerTab, { key: 'ArrowLeft' });
    expect(browseTab).toHaveFocus();
    expect(browseTab).toHaveAttribute('aria-selected', 'true');
    let memoryView = screen.getByTestId('memory-browser-view');
    expect(within(memoryView).getByRole('heading', { name: 'Memory' })).toBeInTheDocument();
    expect(await within(memoryView).findByRole('option', { name: /mock-first-memory-browser/ })).toBeInTheDocument();
    expect(memoryView.parentElement).not.toHaveAttribute('hidden');
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(within(memoryView).getByRole('button', { name: '新建' }));
    let dialog = screen.getByRole('dialog', { name: '新建 Memory' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '标识' }), {
      target: { value: 'app-shell-memory-draft' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '摘要' }), {
      target: { value: 'Draft retained while Memory is hidden.' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '正文' }), {
      target: { value: 'AppShell keeps the Memory view mounted across temporary navigation.' },
    });
    fireEvent.click(screen.getAllByText('工作台')[0]);
    expect(memoryView.parentElement).toHaveAttribute('hidden');
    dialog = screen.getByRole('dialog', { name: '新建 Memory', hidden: true });
    expect(within(dialog).getByRole('textbox', { name: '标识', hidden: true })).toHaveValue('app-shell-memory-draft');
    fireEvent.click(screen.getByRole('button', { name: 'Memory' }));
    dialog = screen.getByRole('dialog', { name: '新建 Memory' });
    expect(within(dialog).getByRole('textbox', { name: '标识' })).toHaveValue('app-shell-memory-draft');
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(createMemory).toHaveBeenCalledOnce());
    expect(await within(memoryView).findByRole('option', { name: /app-shell-memory-draft/ })).toBeInTheDocument();

    const search = within(memoryView).getByRole('searchbox', { name: '搜索 Memory' });
    fireEvent.change(search, { target: { value: '检索边界' } });
    fireEvent.click(within(memoryView).getByRole('button', { name: '搜索' }));
    expect(await within(memoryView).findByRole('option', { name: /chinese-search-notes/ })).toBeInTheDocument();

    fireEvent.click(screen.getAllByText('工作台')[0]);
    expect(await screen.findByText('任务流水线')).toBeInTheDocument();
    expect(memoryView.parentElement).toHaveAttribute('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Memory' }));
    memoryView = screen.getByTestId('memory-browser-view');
    expect(within(memoryView).getByRole('searchbox', { name: '搜索 Memory' })).toHaveValue('检索边界');
    expect(await within(memoryView).findByRole('option', { name: /chinese-search-notes/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    await waitFor(() => expect(
      within(screen.getByTestId('memory-browser-view')).getByRole('searchbox', { name: '搜索 Memory' }),
    ).toHaveValue(''));
    memoryView = screen.getByTestId('memory-browser-view');
    expect(await within(memoryView).findByRole('option', { name: /posix-workspace-conventions/ })).toBeInTheDocument();
    expect(within(memoryView).queryByRole('option', { name: /mock-first-memory-browser/ })).not.toBeInTheDocument();

    fireEvent.change(within(memoryView).getByRole('searchbox', { name: '搜索 Memory' }), {
      target: { value: 'project memory' },
    });
    rerender(<AppShell initialRightDrawerOpen services={{
      ...services,
      memoryBrowser: replacement.memoryBrowser,
      memoryMutation: replacement.memoryMutation,
    }} />);
    await waitFor(() => expect(
      within(screen.getByTestId('memory-browser-view')).getByRole('searchbox', { name: '搜索 Memory' }),
    ).toHaveValue(''));
    await waitFor(() => expect(replacementBrowse).toHaveBeenCalledWith(expect.objectContaining({
      workspacePath: '/home/user/projects/posix-project',
      query: '',
    })));
    expect(browse).toHaveBeenCalledWith(expect.objectContaining({ workspacePath: '/mock/workspace' }));
    expect(browse).toHaveBeenCalledWith(expect.objectContaining({
      workspacePath: '/home/user/projects/posix-project',
    }));
    expect(read).toHaveBeenCalled();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    fireEvent.click(screen.getByRole('button', { name: '收起左侧栏' }));
    fireEvent.click(screen.getByRole('button', { name: 'Memory' }));
    expect(await screen.findByTestId('memory-browser-view')).toBeInTheDocument();
  });

  it('retries Memory accept and honors delete cancellation before canonical removal', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    const accept = vi.spyOn(services.memoryMutation, 'accept');
    const remove = vi.spyOn(services.memoryMutation, 'delete');
    const confirm = vi.spyOn(services.platform.confirm, 'confirm');
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Memory' }));
    const memoryView = screen.getByTestId('memory-browser-view');
    await within(memoryView).findByRole('option', { name: /mock-first-memory-browser/ });
    fireEvent.click(within(memoryView).getByRole('button', { name: '打开关系 untyped-memory-draft' }));
    await within(memoryView).findByRole('heading', { name: 'untyped-memory-draft' });

    runtime.injectError('memory.accept', new Error('memory accept failed'));
    fireEvent.click(within(memoryView).getByRole('button', { name: '接受' }));
    const mutationAlert = await within(memoryView).findByRole('alert');
    expect(mutationAlert).toHaveTextContent('无法接受 Memory，请重试。');
    expect(accept).toHaveBeenCalledOnce();
    runtime.clearError('memory.accept');
    fireEvent.click(within(mutationAlert).getByRole('button', { name: '重试接受' }));
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(memoryView).queryByRole('button', { name: '接受' })).not.toBeInTheDocument());

    services.platform.configure({ confirmResult: false });
    fireEvent.click(within(memoryView).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(remove).not.toHaveBeenCalled();
    expect(within(memoryView).getByRole('heading', { name: 'untyped-memory-draft' })).toBeInTheDocument();

    services.platform.configure({ confirmResult: true });
    fireEvent.click(within(memoryView).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(remove).toHaveBeenCalledOnce());
    await waitFor(() => expect(
      within(memoryView).queryByRole('option', { name: /untyped-memory-draft/ }),
    ).not.toBeInTheDocument());
  });

  it('runs and applies Memory Organizer decisions through the shared AppShell store', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    const runNow = vi.spyOn(services.memoryOrganizer, 'runNow');
    const apply = vi.spyOn(services.memoryOrganizer, 'apply');
    const confirm = vi.spyOn(services.platform.confirm, 'confirm').mockResolvedValue(true);
    const unrelatedMutations = [
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.workspaceDocument, 'save'),
      vi.spyOn(services.skillLibrary, 'setEnablement'),
    ];
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Memory' }));
    await within(screen.getByTestId('memory-browser-view')).findByRole('option', {
      name: /untyped-memory-draft/,
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Organizer' }));
    const organizer = await screen.findByTestId('memory-organizer-view');
    expect(within(organizer).getByRole('heading', { name: 'Memory Organizer' })).toBeVisible();
    expect(await within(organizer).findByText('6 / 500')).toBeVisible();

    fireEvent.click(within(organizer).getByRole('button', { name: '立即运行' }));
    await waitFor(() => expect(runNow).toHaveBeenCalledOnce());
    const applyButton = await within(organizer).findByRole('button', { name: /应用已选 \(2\)/ });
    fireEvent.click(applyButton);
    await waitFor(() => expect(apply).toHaveBeenCalledOnce());
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/合并或删除 Memory/));
    expect(await within(organizer).findByText(/已应用 2 条 Organizer 决策/)).toBeVisible();
    expect(within(organizer).getByText('5 / 500')).toBeVisible();

    fireEvent.click(screen.getByRole('tab', { name: '浏览' }));
    const browser = screen.getByTestId('memory-browser-view');
    await waitFor(() => expect(within(browser).queryByRole('option', {
      name: /untyped-memory-draft/,
    })).not.toBeInTheDocument());
    expect(await within(browser).findByRole('option', { name: /chinese-search-notes/ })).toBeVisible();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('retains Organizer tab state, resets on service replacement, and clears only owned state', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const services = createAppServices(config, runtime);
    const replacement = createAppServices(config, runtime);
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    vi.spyOn(services.platform.confirm, 'confirm').mockResolvedValue(true);
    const clearHistory = vi.spyOn(replacement.memoryOrganizer, 'clearHistory');
    const clearMemory = vi.spyOn(replacement.memoryOrganizer, 'clearMemory');
    const unrelatedMutation = vi.spyOn(services.pipeline, 'create');
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Memory' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Organizer' }));
    let organizer = await screen.findByTestId('memory-organizer-view');
    await within(organizer).findByLabelText('积极');
    fireEvent.click(within(organizer).getByLabelText('积极'));
    fireEvent.change(within(organizer).getByLabelText('Organizer 历史状态'), {
      target: { value: 'failed' },
    });
    await waitFor(() => expect(within(organizer).getByLabelText('Organizer 历史状态')).toHaveValue('failed'));

    fireEvent.click(screen.getAllByText('工作台')[0]);
    expect(organizer.parentElement).toHaveAttribute('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Memory' }));
    organizer = screen.getByTestId('memory-organizer-view');
    expect(within(organizer).getByLabelText('积极')).toBeChecked();
    expect(within(organizer).getByLabelText('Organizer 历史状态')).toHaveValue('failed');

    rerender(<AppShell initialRightDrawerOpen services={{
      ...services,
      memoryBrowser: replacement.memoryBrowser,
      memoryMutation: replacement.memoryMutation,
      memoryOrganizer: replacement.memoryOrganizer,
      platform: replacement.platform,
    }} />);
    organizer = await screen.findByTestId('memory-organizer-view');
    await waitFor(() => expect(within(organizer).getByLabelText('标准')).toBeChecked());
    expect(within(organizer).getByLabelText('Organizer 历史状态')).toHaveValue('all');

    fireEvent.click(within(organizer).getByRole('button', { name: '清空 Organizer 历史' }));
    await waitFor(() => expect(clearHistory).toHaveBeenCalledOnce());
    fireEvent.click(within(organizer).getByRole('button', { name: '清空全部 Memory' }));
    await waitFor(() => expect(clearMemory).toHaveBeenCalledOnce());
    await waitFor(() => expect(within(organizer).getAllByText('0 / 500').length).toBeGreaterThanOrEqual(2));
    fireEvent.click(screen.getByRole('tab', { name: '浏览' }));
    const browser = screen.getByTestId('memory-browser-view');
    expect(await within(browser).findByRole('heading', { name: '当前没有 Memory' })).toBeVisible();
    expect(unrelatedMutation).not.toHaveBeenCalled();
  });
});
