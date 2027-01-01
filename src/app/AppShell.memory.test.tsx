import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { installAppShellTestEnvironment, openExtensionsSection } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Memory Browser (direct mount in simplified Settings)', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('mounts MemoryBrowserView directly without Organizer tabs, preserves state, and resets scope and service', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const },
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

    openExtensionsSection('memory');
    expect(screen.queryByTestId('memory-workspace-view')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Organizer' })).not.toBeInTheDocument();
    let memoryView = screen.getByTestId('memory-browser-view');
    expect(within(memoryView).getByRole('heading', { name: 'Memory' })).toBeInTheDocument();
    expect(await within(memoryView).findByRole('option', { name: /mock-first-memory-browser/ })).toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    await act(async () => { await Promise.resolve(); });
    fireEvent.click(within(memoryView).getByRole('button', { name: '新建' }));
    let dialog = await screen.findByRole('dialog', { name: '新建 Memory' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '标识' }), {
      target: { value: 'app-shell-memory-draft' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '摘要' }), {
      target: { value: 'Draft retained while Memory is hidden.' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '正文' }), {
      target: { value: 'AppShell keeps the Memory view mounted across temporary navigation.' },
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    expect(screen.getByRole('tabpanel', { hidden: true })).toHaveAttribute('hidden');
    dialog = screen.getByRole('dialog', { name: '新建 Memory', hidden: true });
    expect(within(dialog).getByRole('textbox', { name: '标识', hidden: true })).toHaveValue('app-shell-memory-draft');
    openExtensionsSection('memory');
    dialog = screen.getByRole('dialog', { name: '新建 Memory' });
    expect(within(dialog).getByRole('textbox', { name: '标识' })).toHaveValue('app-shell-memory-draft');
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(createMemory).toHaveBeenCalledOnce());
    expect(await within(memoryView).findByRole('option', { name: /app-shell-memory-draft/ })).toBeInTheDocument();

    const search = within(memoryView).getByRole('searchbox', { name: '搜索 Memory' });
    fireEvent.change(search, { target: { value: '检索边界' } });
    fireEvent.click(within(memoryView).getByRole('button', { name: '搜索' }));
    expect(await within(memoryView).findByRole('option', { name: /chinese-search-notes/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    openExtensionsSection('memory');
    memoryView = screen.getByTestId('memory-browser-view');
    expect(within(memoryView).getByRole('searchbox', { name: '搜索 Memory' })).toHaveValue('检索边界');
    expect(await within(memoryView).findByRole('option', { name: /chinese-search-notes/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    openExtensionsSection('memory');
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

    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    fireEvent.click(screen.getByRole('button', { name: '收起左侧栏' }));
    openExtensionsSection('memory');
    expect(await screen.findByTestId('memory-browser-view')).toBeInTheDocument();
  });

  it('retries Memory accept and honors delete cancellation before canonical removal', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const },
      platform: 'mock',
    }, runtime);
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    const accept = vi.spyOn(services.memoryMutation, 'accept');
    const remove = vi.spyOn(services.memoryMutation, 'delete');
    const confirm = vi.spyOn(services.platform.confirm, 'confirm');
    render(<AppShell initialRightDrawerOpen services={services} />);

    openExtensionsSection('memory');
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
});
