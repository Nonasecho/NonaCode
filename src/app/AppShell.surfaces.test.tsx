import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { installAppShellTestEnvironment, renderAppShell } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Right Inspector and Terminal/Jobs drawer', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('preserves Right Inspector active tab, Terminal drawer state, and collapse across workspace changes', async () => {
    renderAppShell({ rightDrawerOpen: true });

    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    expect(within(inspector).getByRole('tab', { name: 'Diff' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(within(inspector).getByRole('tab', { name: '文件' }));
    expect(await screen.findByRole('tree', { name: 'Mock Project 文件树' })).toBeInTheDocument();

    fireEvent.click(within(inspector).getByRole('tab', { name: '终端' }));
    expect(await screen.findByRole('heading', { name: 'Terminal' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));
    expect(await screen.findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    expect(within(inspector).getByRole('tab', { name: '终端' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));
    expect(screen.queryByRole('complementary', { name: '代码检视与终端面板' })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    const reopened = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    expect(within(reopened).getByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true');
    expect(within(reopened).getByRole('tab', { name: '终端' })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens default-closed Terminal and Background Jobs drawer without crossing unrelated mutation boundaries', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const createSession = vi.spyOn(services.terminal, 'createSession');
    const startJob = vi.spyOn(services.backgroundJobs, 'startJob');
    const tunnelCreate = vi.spyOn(services.tunnel, 'create');
    const tunnelStop = vi.spyOn(services.tunnel, 'stop');
    const unrelatedMutations = [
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
    ];
    render(<AppShell initialRightDrawerOpen services={services} />);
    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });

    fireEvent.click(within(inspector).getByRole('tab', { name: '终端' }));
    expect(await screen.findByRole('heading', { name: 'Terminal' })).toBeInTheDocument();
    const create = screen.getByRole('button', { name: '新建 Terminal 会话' });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await screen.findByRole('option', { name: /Terminal 3/ })).toBeInTheDocument();

    fireEvent.click(within(inspector).getByRole('tab', { name: /后台任务/ }));
    expect(await screen.findByRole('heading', { name: 'Background Jobs' })).toBeInTheDocument();
    const command = screen.getByRole('textbox', { name: '模拟命令' });
    fireEvent.change(command, { target: { value: 'status' } });
    fireEvent.click(screen.getByRole('button', { name: '启动 Background Job' }));
    expect(await screen.findByRole('option', { name: /^status/ })).toBeInTheDocument();
    expect(within(inspector).getByRole('tab', { name: /后台任务/ })).toHaveTextContent('2');

    expect(createSession).toHaveBeenCalledOnce();
    expect(startJob).toHaveBeenCalledOnce();
    expect(tunnelCreate).not.toHaveBeenCalled();
    expect(tunnelStop).not.toHaveBeenCalled();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('keeps local Right Inspector tab and drawer interactions isolated from every business mutation boundary', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const mutationSpies = [
      vi.spyOn(services.workspace, 'add'),
      vi.spyOn(services.workspace, 'remove'),
      vi.spyOn(services.workspace, 'setActive'),
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.pipeline, 'mutateLifecycle'),
      vi.spyOn(services.conversationCatalog, 'select'),
      vi.spyOn(services.conversationCatalog, 'create'),
      vi.spyOn(services.conversationCatalog, 'rename'),
      vi.spyOn(services.conversationCatalog, 'delete'),
      vi.spyOn(services.conversationCatalog, 'setPinned'),
      vi.spyOn(services.conversationCatalog, 'setShared'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.fileTree, 'create'),
      vi.spyOn(services.fileTree, 'rename'),
      vi.spyOn(services.fileTree, 'delete'),
      vi.spyOn(services.workspaceDocument, 'save'),
      vi.spyOn(services.gitReview, 'setViewed'),
      vi.spyOn(services.providerModelSettings, 'mutateSettings'),
      vi.spyOn(services.providerModelSettings, 'applyImport'),
      vi.spyOn(services.agentCatalog, 'mutateCatalog'),
      vi.spyOn(services.stageWorkflow, 'mutateWorkflow'),
      vi.spyOn(services.stageWorkflow, 'restoreDefaults'),
      vi.spyOn(services.executionPolicy, 'updateStagePolicy'),
      vi.spyOn(services.executionPolicy, 'restorePolicyDefaults'),
      vi.spyOn(services.messageBus, 'sendMessage'),
      vi.spyOn(services.todo, 'mutateTodo'),
      vi.spyOn(services.tunnel, 'create'),
      vi.spyOn(services.tunnel, 'stop'),
    ];
    render(<AppShell initialRightDrawerOpen services={services} />);
    await screen.findByRole('region', { name: '对话记录' });
    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    mutationSpies.forEach((spy) => spy.mockClear());

    fireEvent.click(within(inspector).getByRole('tab', { name: '文件' }));
    fireEvent.click(within(inspector).getByRole('tab', { name: 'Diff' }));
    fireEvent.click(within(inspector).getByRole('tab', { name: '终端' }));
    fireEvent.click(within(inspector).getByRole('button', { name: '折叠终端抽屉' }));
    fireEvent.click(within(inspector).getByRole('button', { name: '展开终端抽屉' }));
    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));
    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));

    mutationSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });
});
