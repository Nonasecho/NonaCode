import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { tunnelCapabilities, type TunnelWorkspaceSnapshot } from '../domain/tunnel';
import type { TunnelService } from '../contracts/TunnelService';
import { toolDockSurfaceCatalogFixture } from '../mocks/fixtures/capabilityFixtures';
import { installAppShellTestEnvironment, mockToolDockTabRects, renderAppShell } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Tool dock, tunnel and terminal', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('preserves Tool Dock order, active surface, width, and collapse across view and workspace changes', async () => {
    renderAppShell();

    await screen.findByRole('tab', { name: /流水线/ });
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    const dockTablist = screen.getByRole('tablist', { name: '工具 Dock 标签' });
    mockToolDockTabRects(dockTablist, [100, 100]);
    const dockTabs = screen.getAllByRole('tab');
    fireEvent.pointerDown(dockTabs[1], { pointerId: 1, button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(dockTabs[1], { pointerId: 1, clientX: 30, clientY: 20 });
    fireEvent.pointerUp(dockTabs[1], { pointerId: 1 });
    const separator = screen.getByRole('separator', { name: '调整工具 Dock 宽度' });
    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator).toHaveAttribute('aria-valuenow', '444');
    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));
    expect(await screen.findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    // Collapsing hides the whole drawer; reopening restores the same dock state.
    expect(screen.queryByLabelText('工具 Dock')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    const dock = await screen.findByLabelText('工具 Dock');

    expect(within(dock).getAllByRole('tab').map((tab) => tab.id)).toEqual([
      'tool-dock-tab-terminal',
      'tool-dock-tab-pipelines',
    ]);
    expect(within(dock).getByRole('tab', { name: 'Terminal' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dock).getByRole('separator', { name: '调整工具 Dock 宽度' })).toHaveAttribute(
      'aria-valuenow',
      '444',
    );
  });

  it('keeps the newest Tool Dock catalog when the capability adapter is replaced', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    services.capability.getToolDockSurfaceCatalog = vi.fn().mockResolvedValue({
      revision: 4,
      surfaces: toolDockSurfaceCatalogFixture.surfaces.map((surface) => ({
        ...surface,
        label: surface.id === 'pipelines' ? '流水线 v4' : surface.label,
      })),
    });
    const staleServices = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    staleServices.capability.getToolDockSurfaceCatalog = vi.fn().mockResolvedValue({
      revision: 3,
      surfaces: toolDockSurfaceCatalogFixture.surfaces.map((surface) => ({
        ...surface,
        label: surface.id === 'pipelines' ? '过期流水线' : surface.label,
      })),
    });

    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);
    expect(await screen.findByRole('tab', { name: /流水线 v4/ })).toBeInTheDocument();

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, capability: staleServices.capability }} />);
    await waitFor(() => {
      expect(staleServices.capability.getToolDockSurfaceCatalog).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByRole('tab', { name: /流水线 v4/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /过期流水线/ })).not.toBeInTheDocument();
  });

  it('clears a replaced Tunnel service projection and ignores its late result', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    let resolveOld!: (snapshot: TunnelWorkspaceSnapshot) => void;
    const oldSnapshot: TunnelWorkspaceSnapshot = {
      workspacePath: '/mock/workspace',
      revision: 1,
      capabilities: { ...tunnelCapabilities },
      tunnel: null,
    };
    const replacementSnapshot: TunnelWorkspaceSnapshot = {
      workspacePath: '/mock/workspace',
      revision: 1,
      capabilities: { ...tunnelCapabilities },
      tunnel: {
        id: 'replacement-tunnel',
        localPort: 4_174,
        publicUrl: 'https://local-tunnel.preview.invalid/replacement-tunnel',
        status: 'active',
        createdAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        stoppedAt: null,
        failureMessage: null,
      },
    };
    const oldTunnel: TunnelService = {
      getCapabilities: () => ({ ...tunnelCapabilities }),
      load: vi.fn(() => new Promise<TunnelWorkspaceSnapshot>((resolve) => { resolveOld = resolve; })),
      create: vi.fn().mockResolvedValue(oldSnapshot),
      stop: vi.fn().mockResolvedValue(oldSnapshot),
    };
    const newTunnel: TunnelService = {
      getCapabilities: () => ({ ...tunnelCapabilities }),
      load: vi.fn().mockResolvedValue(replacementSnapshot),
      create: vi.fn().mockResolvedValue(replacementSnapshot),
      stop: vi.fn().mockResolvedValue(replacementSnapshot),
    };

    const { rerender } = render(<AppShell initialRightDrawerOpen services={{ ...services, tunnel: oldTunnel }} />);
    await screen.findByRole('tab', { name: /流水线/ });
    await waitFor(() => expect(oldTunnel.load).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Local Tunnel' }));
    expect(await screen.findByText('正在加载 Local Tunnel…')).toBeInTheDocument();

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, tunnel: newTunnel }} />);
    expect(await screen.findByText('https://local-tunnel.preview.invalid/replacement-tunnel')).toBeInTheDocument();
    act(() => resolveOld(oldSnapshot));
    await waitFor(() => expect(screen.getByText('https://local-tunnel.preview.invalid/replacement-tunnel')).toBeInTheDocument());
    expect(screen.queryByText('还没有模拟 Tunnel')).not.toBeInTheDocument();
  });

  it('opens default-closed Terminal and Background Jobs without crossing unrelated mutation boundaries', async () => {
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
    await screen.findByRole('tab', { name: /流水线/ });

    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    expect(await screen.findByRole('heading', { name: 'Terminal' })).toBeInTheDocument();
    const create = screen.getByRole('button', { name: '新建 Terminal 会话' });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await screen.findByRole('option', { name: /Terminal 3/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '后台任务' }));
    expect(await screen.findByRole('heading', { name: 'Background Jobs' })).toBeInTheDocument();
    const command = screen.getByRole('textbox', { name: '模拟命令' });
    fireEvent.change(command, { target: { value: 'status' } });
    fireEvent.click(screen.getByRole('button', { name: '启动 Background Job' }));
    expect(await screen.findByRole('option', { name: /^status/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /后台任务/ })).toHaveTextContent('2');

    expect(createSession).toHaveBeenCalledOnce();
    expect(startJob).toHaveBeenCalledOnce();
    expect(tunnelCreate).not.toHaveBeenCalled();
    expect(tunnelStop).not.toHaveBeenCalled();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('runs the workspace-scoped Local Tunnel flow without crossing unrelated boundaries', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const createTunnel = vi.spyOn(services.tunnel, 'create');
    const stopTunnel = vi.spyOn(services.tunnel, 'stop');
    const unrelatedMutations = [
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.pipeline, 'mutateLifecycle'),
      vi.spyOn(services.terminal, 'createSession'),
      vi.spyOn(services.backgroundJobs, 'startJob'),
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
      vi.spyOn(services.platform.directory, 'pickDirectory'),
      vi.spyOn(services.platform.confirm, 'confirm'),
    ];
    render(<AppShell initialRightDrawerOpen services={services} />);
    await screen.findByRole('tab', { name: /流水线/ });

    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Local Tunnel' }));
    expect(await screen.findByRole('heading', { name: 'Local Tunnel' })).toBeInTheDocument();
    expect(await screen.findByLabelText('Local Tunnel 公开 URL')).toHaveTextContent(
      'https://local-tunnel.preview.invalid/tunnel-fixture-active',
    );
    expect(screen.getByRole('tab', { name: /Local Tunnel/ })).toHaveTextContent('1');

    const stop = screen.getByRole('button', { name: '停止 Local Tunnel' });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);
    await waitFor(() => expect(screen.getAllByText('已停止').length).toBeGreaterThan(0));
    expect(stopTunnel).toHaveBeenCalledOnce();
    expect(screen.getByRole('tab', { name: /Local Tunnel/ }).textContent).toBe('Local Tunnel');

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    expect(await screen.findByText('还没有模拟 Tunnel')).toBeInTheDocument();
    const port = screen.getByRole('spinbutton', { name: '本地端口' });
    await waitFor(() => expect(port).toBeEnabled());
    fireEvent.change(port, { target: { value: '4312' } });
    fireEvent.click(screen.getByRole('button', { name: '创建 Local Tunnel' }));
    expect(await screen.findByLabelText('Local Tunnel 公开 URL')).toHaveTextContent(
      'https://local-tunnel.preview.invalid/',
    );
    expect(createTunnel).toHaveBeenCalledWith(expect.objectContaining({
      action: 'create-tunnel',
      workspacePath: '/home/user/projects/posix-project',
      localPort: 4312,
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Mock Project：/mock/workspace' }));
    await waitFor(() => expect(screen.getAllByText('已停止').length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: '停止 Local Tunnel' })).not.toBeInTheDocument();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('keeps local Tool Dock interactions isolated from every business mutation boundary', async () => {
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
    await screen.findByRole('tab', { name: /流水线/ });
    mutationSpies.forEach((spy) => spy.mockClear());

    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terminal' }));
    const tablist = screen.getByRole('tablist', { name: '工具 Dock 标签' });
    mockToolDockTabRects(tablist, [100, 100]);
    const tabButtons = screen.getAllByRole('tab');
    fireEvent.pointerDown(tabButtons[1], { pointerId: 1, button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(tabButtons[1], { pointerId: 1, clientX: 30, clientY: 20 });
    fireEvent.pointerUp(tabButtons[1], { pointerId: 1 });
    fireEvent.keyDown(screen.getByRole('separator', { name: '调整工具 Dock 宽度' }), {
      key: 'ArrowLeft',
    });
    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));
    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    fireEvent.click(within(screen.getByLabelText('工具 Dock')).getByRole('tab', {
      name: 'Terminal',
    }));
    fireEvent.click(screen.getByRole('button', { name: '关闭流水线标签' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭Terminal标签' }));
    fireEvent.click(screen.getAllByRole('button', { name: '打开工具标签' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: '流水线' }));

    mutationSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });
});
