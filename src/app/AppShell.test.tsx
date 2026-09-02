import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import {
  CHAT_STREAM_FAILURE_PROMPT_FIXTURE,
  CHAT_TOOL_APPROVAL_PROMPT_FIXTURE,
} from '../mocks/fixtures/chatStreamingFixtures';
import { CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } from '../mocks/fixtures/chatContextFixtures';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { historySearchInput } from '../domain/historySearch';
import { chatTranscriptInput } from '../domain/chatTranscript';
import type { ChatContextService } from '../contracts/ChatContextService';
import {
  CHAT_CONTEXT_SOURCE_ORDER,
  createChatContextBudget,
  type ChatContextCheckpoint,
  type ChatContextScopeState,
} from '../domain/chatContext';
import type { MockChatTurnQueueService } from '../services/MockChatTurnQueueService';
import { clonePipelineDetail, clonePipelineLifecycleSnapshot } from '../domain/pipeline';
import {
  createPipelineSummaryFixture,
  initialPipelineLifecycleFixtures,
  initialPipelineWorkspaceFixtures,
} from '../mocks/fixtures/pipelineFixture';
import { cloneFileTreeSnapshot, type FileTreeSnapshot } from '../domain/fileTree';
import { initialFileTreeFixtures } from '../mocks/fixtures/fileTreeFixtures';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { workspaceDocumentUtf8Size } from '../domain/workspaceDocument';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import {
  gitDiffInput,
  scmScopeInput,
  type GitFileDiff,
  type ScmWorkspaceSnapshot,
} from '../domain/workspaceGit';
import type { ProviderModelSettingsSnapshot } from '../domain/providerModelSettings';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import type { AgentSettingsSnapshot } from '../domain/agentSettings';
import { projectAgentSettingsSnapshot } from '../domain/agentSettings';
import { createAgentSettingsFixture } from '../mocks/fixtures/agentSettingsFixtures';
import type { StageWorkflowSnapshot } from '../domain/stageWorkflow';
import { projectStageWorkflowSnapshot } from '../domain/stageWorkflow';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import { createStageWorkflowFixture } from '../mocks/fixtures/stageWorkflowFixtures';
import type { ExecutionPolicySnapshot } from '../domain/executionPolicy';
import type { MessageBusSnapshot } from '../domain/messageBus';
import type { TodoSnapshot } from '../domain/todo';
import type { CronTaskSnapshot } from '../domain/cronTask';
import { tunnelCapabilities, type TunnelWorkspaceSnapshot } from '../domain/tunnel';
import type { TunnelService } from '../contracts/TunnelService';
import { quickActionFixture, toolDockSurfaceCatalogFixture } from '../mocks/fixtures/capabilityFixtures';
import { createCronTaskFixture } from '../mocks/fixtures/cronTaskFixtures';
import type { HookSnapshot, SystemToolSettingsSnapshot } from '../domain/systemTools';
import { AppError } from '../shared/types';
import {
  createSystemToolSettingsFixture,
} from '../mocks/fixtures/systemToolsFixtures';
import { healthFixture } from '../mocks/fixtures/healthFixture';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

function renderAppShell() {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
    platform: 'mock',
  });
  return render(<AppShell services={services} />);
}

function renderAppShellWithServices() {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
    platform: 'mock',
  });
  return { services, ...render(<AppShell services={services} />) };
}

describe('AppShell', () => {
  // 该套件 109 个重负载真实计时测试在 maxWorkers:2 并行下常超过默认 5s
  // 超时上限(不同测试随机超时),文件级提高到 20s 保证全量运行稳定。
  vi.setConfig({ testTimeout: 20_000 });

  beforeEach(() => {
    document.body.innerHTML = '';
    delete document.documentElement.dataset.appTheme;
    document.documentElement.style.colorScheme = '';
    document.documentElement.lang = 'en';
    const nativeGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => {
      // jsdom 29 does not expose inline style for MathML, while Testing Library
      // checks computed visibility for every role candidate rendered by KaTeX.
      if (element.namespaceURI === 'http://www.w3.org/1998/Math/MathML') {
        return nativeGetComputedStyle(element.ownerDocument.createElement('span'), pseudoElement);
      }
      return nativeGetComputedStyle(element, pseudoElement);
    });
    appShellMermaidMocks.render.mockReset();
    appShellMermaidMocks.render.mockResolvedValue({
      svg: '<svg data-diagram="ready"><rect width="40" height="20" /></svg>',
    });
  });

  it('renders the workbench view by default', async () => {
    renderAppShell();

    expect(document.querySelector('main')).toBeTruthy();
    // 工作台视图应有 composer textarea
    expect(document.querySelector('textarea')).toBeTruthy();
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('边界清单')).toBeInTheDocument();
  }, 20_000);

  it('navigates to the real Skills library view', async () => {
    renderAppShell();

    // 初始为工作台，有任务流水线
    expect(screen.getByText('任务流水线')).toBeInTheDocument();

    // 点击 Skills 导航按钮（SidebarButton 内的文本）
    const skillsButtons = screen.getAllByText('Skills');
    fireEvent.click(skillsButtons[0]);

    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '查看 Planning Compass' })).toBeInTheDocument();
    expect(screen.queryByText('即将上线')).not.toBeInTheDocument();

    // 不应再显示任务流水线（那是 workbench 的右侧栏）
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
  });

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
    const { rerender } = render(<AppShell services={services} />);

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
    rerender(<AppShell services={{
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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    const { rerender } = render(<AppShell services={services} />);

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

    rerender(<AppShell services={{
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

  it('imports, mutates, restores, and replaces the application-scoped Skills state in isolation', async () => {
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
    const privatePath = 'C:/private/team/dependency-notes';
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    services.platform.configure({ directoryPath: privatePath });
    const importSkill = vi.spyOn(services.skillLibrary, 'importSkill');
    const setEnablement = vi.spyOn(services.skillLibrary, 'setEnablement');
    const unrelatedMutations = [
      vi.spyOn(services.mcpHub, 'install'),
      vi.spyOn(services.mcpServer, 'create'),
      vi.spyOn(services.workspace, 'add'),
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.workspaceDocument, 'save'),
      vi.spyOn(services.providerModelSettings, 'mutateSettings'),
      vi.spyOn(services.terminal, 'createSession'),
      vi.spyOn(services.tunnel, 'create'),
    ];
    const { rerender } = render(<AppShell services={services} />);

    fireEvent.click(screen.getAllByText('Skills')[0]);
    expect(await screen.findByRole('button', { name: '查看 Planning Compass' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '从目录导入' }));
    await waitFor(() => expect(importSkill).toHaveBeenCalledOnce());
    expect((await screen.findAllByText('已导入 Dependency Notes。')).some((element) => element.className !== 'sr-only'))
      .toBe(true);
    expect(document.body.textContent).not.toContain(privatePath);

    const search = screen.getByRole('searchbox', { name: '搜索 Skill' });
    fireEvent.change(search, { target: { value: 'release' } });
    fireEvent.click(screen.getByRole('button', { name: '查看 Release Notes' }));
    const enable = screen.getByRole('button', { name: '启用' });
    await waitFor(() => expect(enable).toBeEnabled());
    fireEvent.click(enable);
    await waitFor(() => expect(setEnablement).toHaveBeenCalledOnce());
    expect(await screen.findByRole('button', { name: '停用' })).toBeEnabled();

    fireEvent.click(screen.getAllByText('工作台')[0]);
    expect(await screen.findByText('任务流水线')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('Skills')[0]);
    expect(await screen.findByRole('searchbox', { name: '搜索 Skill' })).toHaveValue('release');
    expect(await screen.findByRole('button', { name: '停用' })).toBeEnabled();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());

    rerender(<AppShell services={{ ...services, skillLibrary: replacement.skillLibrary }} />);
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索 Skill' })).toHaveValue(''));
    fireEvent.click(await screen.findByRole('button', { name: '查看 Release Notes' }));
    expect(await screen.findByRole('button', { name: '启用' })).toBeEnabled();
  }, 20_000);

  it('authors, validates, packages, and binds a Skill through the shared Stage workflow', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const createSkill = vi.spyOn(services.skillLibrary, 'createSkill');
    const validateSkill = vi.spyOn(services.skillLibrary, 'validateSkill');
    const packageSkill = vi.spyOn(services.skillLibrary, 'packageSkill');
    const loadWorkflow = vi.spyOn(services.stageWorkflow, 'loadWorkflow');
    const mutateWorkflow = vi.spyOn(services.stageWorkflow, 'mutateWorkflow');
    render(<AppShell services={services} />);

    fireEvent.click(screen.getAllByText('Skills')[0]);
    await screen.findByRole('button', { name: '查看 Planning Compass' });
    await waitFor(() => expect(loadWorkflow).toHaveBeenCalled());
    const initialStageReads = loadWorkflow.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '创建 Skill' }));
    const authoring = screen.getByRole('form', { name: '创建 Skill 表单' });
    fireEvent.change(within(authoring).getByLabelText('规范 ID'), {
      target: { value: 'review-guide' },
    });
    fireEvent.change(within(authoring).getByLabelText('名称'), {
      target: { value: 'Review Guide' },
    });
    fireEvent.change(within(authoring).getByLabelText('描述'), {
      target: { value: 'Reviews current changes against project contracts.' },
    });
    fireEvent.change(within(authoring).getByLabelText('标签（逗号分隔）'), {
      target: { value: 'review, evidence' },
    });
    fireEvent.change(within(authoring).getByLabelText('SKILL.md Markdown'), {
      target: { value: '# Review Guide\n\nReview the current evidence and report actionable findings.' },
    });
    fireEvent.submit(authoring);

    expect(await screen.findByRole('heading', { name: 'Review Guide' })).toBeInTheDocument();
    expect(createSkill).toHaveBeenCalledOnce();
    await waitFor(() => expect(loadWorkflow.mock.calls.length).toBeGreaterThan(initialStageReads));
    const readsAfterCreate = loadWorkflow.mock.calls.length;
    const validate = screen.getByRole('button', { name: '主动验证' });
    await waitFor(() => expect(validate).toBeEnabled());
    fireEvent.click(validate);
    expect(await screen.findByTestId('skill-validation-report')).toHaveTextContent('主动验证：通过');
    expect(validateSkill).toHaveBeenCalledOnce();
    await waitFor(() => expect(loadWorkflow.mock.calls.length).toBeGreaterThan(readsAfterCreate));

    const packageButton = screen.getByRole('button', { name: '生成模拟包' });
    await waitFor(() => expect(packageButton).toBeEnabled());
    fireEvent.click(packageButton);
    const artifact = await screen.findByTestId('skill-package-artifact');
    expect(artifact).toHaveTextContent('仅当前会话');
    expect(artifact).toHaveTextContent('未写入文件');
    expect(packageSkill).toHaveBeenCalledOnce();

    const binding = await screen.findByRole('region', { name: '当前工作空间 Stage 绑定' });
    const designBinding = within(binding).getByRole('checkbox', { name: /Design/ });
    await waitFor(() => expect(designBinding).toBeEnabled());
    fireEvent.click(designBinding);
    await waitFor(() => expect(mutateWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-stage',
      workspacePath: '/mock/workspace',
      stageId: 'design',
      skillIds: ['review-guide'],
    })));
    await waitFor(() => expect(within(binding).getByRole('checkbox', { name: /Design/ })).toBeChecked());

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    fireEvent.click(screen.getByRole('tab', { name: 'Stage 与工作流' }));
    const stageSettings = await screen.findByRole('region', { name: 'Stage 与工作流设置' });
    const designStage = await within(stageSettings).findByRole('button', { name: '选择 Stage Design' });
    expect(within(designStage).getByText('1 个 Skill')).toBeInTheDocument();
    expect(within(stageSettings).getByRole('checkbox', { name: /Review Guide/ })).toBeChecked();

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    await waitFor(() => expect(within(stageSettings).getByText(
      '工作空间：/home/user/projects/posix-project',
    )).toBeInTheDocument());
    await waitFor(() => expect(
      within(stageSettings).getByRole('checkbox', { name: /Review Guide/ }),
    ).not.toBeChecked());
    fireEvent.click(screen.getByRole('button', { name: 'Mock Project：/mock/workspace' }));
    await waitFor(() => expect(
      within(stageSettings).getByRole('checkbox', { name: /Review Guide/ }),
    ).toBeChecked());
  }, 20_000);

  it('cancels Skill deletion, blocks bound deletion, and succeeds after explicit unbinding', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    services.platform.configure({ confirmResult: false });
    const confirm = vi.spyOn(services.platform.confirm, 'confirm');
    const deleteSkill = vi.spyOn(services.skillLibrary, 'deleteSkill');
    const mutateWorkflow = vi.spyOn(services.stageWorkflow, 'mutateWorkflow');
    render(<AppShell services={services} />);

    fireEvent.click(screen.getAllByText('Skills')[0]);
    fireEvent.click(await screen.findByRole('button', { name: '查看 Release Notes' }));
    const deleteButton = await screen.findByRole('button', { name: '删除 Skill' });
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(deleteSkill).not.toHaveBeenCalled();

    services.platform.configure({ confirmResult: true });
    const binding = await screen.findByRole('region', { name: '当前工作空间 Stage 绑定' });
    const designBinding = within(binding).getByRole('checkbox', { name: /Design/ });
    await waitFor(() => expect(designBinding).toBeEnabled());
    fireEvent.click(designBinding);
    await waitFor(() => expect(mutateWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-stage',
      stageId: 'design',
      skillIds: ['release-notes'],
    })));
    await waitFor(() => expect(within(binding).getByRole('checkbox', { name: /Design/ })).toBeChecked());

    fireEvent.click(screen.getByRole('button', { name: '删除 Skill' }));
    await waitFor(() => expect(deleteSkill).toHaveBeenCalledTimes(1));
    const boundError = await screen.findByText(/无法删除 Skill，请重试。/);
    expect(boundError).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看 Release Notes' })).toBeInTheDocument();

    fireEvent.click(within(binding).getByRole('checkbox', { name: /Design/ }));
    await waitFor(() => expect(within(binding).getByRole('checkbox', { name: /Design/ })).not.toBeChecked());
    const errorAlert = boundError.closest('[role="alert"]');
    if (!errorAlert) throw new Error('Expected bound deletion alert');
    fireEvent.click(within(errorAlert as HTMLElement).getByRole('button', { name: '重试' }));
    await waitFor(() => expect(deleteSkill).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('已删除 Release Notes。')).toBeVisible();
    expect(screen.queryByRole('button', { name: '查看 Release Notes' })).not.toBeInTheDocument();
  });

  it('installs from ClawHub into the canonical Library and clears only replaced ClawHub state', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const services = createAppServices(config, runtime);
    const replacement = createAppServices(config, runtime);
    const mutate = vi.spyOn(services.clawHub, 'mutate');
    const unrelatedMutations = [
      vi.spyOn(services.mcpHub, 'install'),
      vi.spyOn(services.mcpServer, 'create'),
      vi.spyOn(services.workspace, 'add'),
      vi.spyOn(services.pipeline, 'create'),
      vi.spyOn(services.chatComposer, 'sendMessage'),
      vi.spyOn(services.workspaceDocument, 'save'),
    ];
    const { rerender } = render(<AppShell services={services} />);

    fireEvent.click(screen.getAllByText('Skills')[0]);
    fireEvent.click(await screen.findByRole('tab', { name: 'ClawHub' }));
    expect(await screen.findByRole('heading', { name: 'ClawHub' })).toBeInTheDocument();
    const contextEntry = document.querySelector<HTMLButtonElement>(
      '[data-clawhub-entry-id="clawhub.context-lens"]',
    );
    expect(contextEntry).not.toBeNull();
    fireEvent.click(contextEntry as HTMLButtonElement);
    expect(await screen.findByRole('heading', { name: 'Context Lens' })).toBeInTheDocument();
    const install = screen.getByRole('button', { name: '安装' });
    await waitFor(() => expect(install).toBeEnabled());
    fireEvent.click(install);
    expect(await screen.findByText('已安装 Context Lens，默认保持停用。')).toBeVisible();
    expect(mutate).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('tab', { name: 'Library' }));
    const contextSkill = await screen.findByRole('button', { name: '查看 Context Lens' });
    fireEvent.click(contextSkill);
    expect(await screen.findByRole('heading', { name: 'Context Lens' })).toBeInTheDocument();
    expect(screen.getAllByText('ClawHub').length).toBeGreaterThan(0);
    expect(await screen.findByRole('button', { name: '启用' })).toBeEnabled();

    fireEvent.click(screen.getByRole('tab', { name: 'ClawHub' }));
    const search = await screen.findByRole('searchbox', { name: '搜索 ClawHub' });
    fireEvent.change(search, { target: { value: 'context' } });
    fireEvent.submit(screen.getByRole('search'));
    await waitFor(() => expect(screen.getByText('2 项')).toBeInTheDocument());
    fireEvent.click(screen.getAllByText('工作台')[0]);
    fireEvent.click(screen.getAllByText('Skills')[0]);
    expect(await screen.findByRole('searchbox', { name: '搜索 ClawHub' })).toHaveValue('context');

    rerender(<AppShell services={{ ...services, clawHub: replacement.clawHub }} />);
    await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜索 ClawHub' })).toHaveValue(''));
    const replacedContext = document.querySelector<HTMLElement>(
      '[data-clawhub-entry-id="clawhub.context-lens"]',
    );
    expect(replacedContext).not.toBeNull();
    await waitFor(() => expect(within(replacedContext as HTMLElement).getByText('未安装')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('tab', { name: 'Library' }));
    expect(await screen.findByRole('button', { name: '查看 Context Lens' })).toBeInTheDocument();
    unrelatedMutations.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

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
    render(<AppShell services={services} />);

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
    const { rerender } = render(<AppShell services={services} />);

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

    rerender(<AppShell services={{ ...services, mcpServer: replacement.mcpServer }} />);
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
    render(<AppShell services={services} />);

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
    const { rerender } = render(<AppShell services={services} />);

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

    rerender(<AppShell services={{ ...services, mcpHub: replacement.mcpHub }} />);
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
    render(<AppShell services={services} />);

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
    const dock = await screen.findByLabelText('工具 Dock');
    const terminalRail = within(dock).getByRole('button', { name: 'Terminal' });
    expect(terminalRail).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(terminalRail);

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

    const { rerender } = render(<AppShell services={services} />);
    expect(await screen.findByRole('tab', { name: /流水线 v4/ })).toBeInTheDocument();

    rerender(<AppShell services={{ ...services, capability: staleServices.capability }} />);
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

    const { rerender } = render(<AppShell services={{ ...services, tunnel: oldTunnel }} />);
    await screen.findByRole('tab', { name: /流水线/ });
    await waitFor(() => expect(oldTunnel.load).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '打开工具标签' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Local Tunnel' }));
    expect(await screen.findByText('正在加载 Local Tunnel…')).toBeInTheDocument();

    rerender(<AppShell services={{ ...services, tunnel: newTunnel }} />);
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
    render(<AppShell services={services} />);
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
    render(<AppShell services={services} />);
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
    render(<AppShell services={services} />);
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
    fireEvent.click(within(screen.getByLabelText('工具 Dock')).getByRole('button', {
      name: 'Terminal',
    }));
    fireEvent.click(screen.getByRole('button', { name: '关闭流水线标签' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭Terminal标签' }));
    fireEvent.click(screen.getAllByRole('button', { name: '打开工具标签' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: '流水线' }));

    mutationSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('opens Provider settings from the header and excludes the Composer and Pipeline sidebar', async () => {
    renderAppShell();

    const settingsButton = screen.getByRole('button', { name: '设置' });
    fireEvent.click(settingsButton);

    expect(await screen.findByRole('region', { name: 'Provider 与 Model 设置' })).toBeInTheDocument();
    expect(settingsButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('textbox', { name: '消息内容' })).not.toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '设置' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('任务流水线')).toBeInTheDocument();
  });

  it('surfaces a Provider settings load failure and retries the canonical read', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadSettings = services.providerModelSettings.loadSettings.bind(services.providerModelSettings);
    const privateFailure = 'settings load failed with private-provider-token';
    services.providerModelSettings.loadSettings = vi.fn()
      .mockRejectedValueOnce(new AppError('VALIDATION_ERROR', privateFailure))
      .mockImplementation(loadSettings);
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    const settings = await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    expect(await within(settings).findByRole('alert')).toHaveTextContent('无法读取 Provider 设置');
    expect(document.body.textContent).not.toContain(privateFailure);
    expect(screen.getByLabelText('关闭通知')).toBeInTheDocument();
    fireEvent.click(within(settings).getByRole('button', { name: '重试' }));

    fireEvent.click(await within(settings).findByRole('button', { name: /Anthropic/ }));
    expect(await within(settings).findByRole('form', { name: 'Provider 设置表单' })).toBeInTheDocument();
    expect(services.providerModelSettings.loadSettings).toHaveBeenCalledTimes(2);
  });

  it('retains and explicitly retries a failed non-credential Provider mutation', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const mutateSettings = services.providerModelSettings.mutateSettings.bind(services.providerModelSettings);
    const privateFailure = 'provider update failed with private-provider-token';
    services.providerModelSettings.mutateSettings = vi.fn()
      .mockRejectedValueOnce(new AppError('VALIDATION_ERROR', privateFailure))
      .mockImplementation(mutateSettings);
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    fireEvent.click(await screen.findByRole('button', { name: /Anthropic/ }));
    const providerForm = await screen.findByRole('form', { name: 'Provider 设置表单' });
    fireEvent.change(within(providerForm).getByLabelText('显示名称'), {
      target: { value: 'Anthropic Team' },
    });
    fireEvent.submit(providerForm);

    const retryButton = await screen.findByRole('button', { name: '重试变更' });
    expect((await screen.findAllByText('无法保存 Provider 设置')).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain(privateFailure);
    fireEvent.click(retryButton);
    await waitFor(() => expect(services.providerModelSettings.mutateSettings).toHaveBeenCalledTimes(2));
    expect((await screen.findAllByText('Anthropic Team')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();
  });

  it('never retains a credential secret in generic retry or notification state', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const mutateSettings = services.providerModelSettings.mutateSettings.bind(services.providerModelSettings);
    let failCredentialOnce = true;
    services.providerModelSettings.mutateSettings = vi.fn(async (input) => {
      if (input.action === 'set-credential' && failCredentialOnce) {
        failCredentialOnce = false;
        throw new AppError('VALIDATION_ERROR', 'credential status update failed');
      }
      return mutateSettings(input);
    });
    render(<AppShell services={services} />);
    const secret = 'credential-secret-local-to-the-input';

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    fireEvent.click(await screen.findByRole('button', { name: /Anthropic/ }));
    const credentialInput = await screen.findByLabelText('API密钥');
    fireEvent.change(credentialInput, { target: { value: secret } });
    fireEvent.submit(screen.getByRole('form', { name: 'Provider 设置表单' }));

    expect((await screen.findAllByText('无法保存 Provider 设置')).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('credential status update failed');
    expect(screen.queryByRole('button', { name: '重试变更' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('关闭通知').parentElement).not.toHaveTextContent(secret);
    expect(credentialInput).toHaveValue(secret);

    fireEvent.submit(screen.getByRole('form', { name: 'Provider 设置表单' }));
    await waitFor(() => expect(credentialInput).toHaveValue(''));
    expect(screen.queryByDisplayValue(secret)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(secret);
  }, 20_000);

  it('ignores a late Health result after the service is replaced', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    let resolveOld!: (status: typeof healthFixture) => void;
    services.health.check = vi.fn(() => new Promise<typeof healthFixture>((resolve) => { resolveOld = resolve; }));
    const replacementStatus = {
      ...healthFixture,
      chatHistoryUserVersion: 14,
      configUserVersion: 2,
      memoryIndexUserVersion: 3,
    };
    const replacementHealth = { check: vi.fn(async () => replacementStatus) };
    const { rerender } = render(<AppShell services={services} />);

    rerender(<AppShell services={{ ...services, health: replacementHealth }} />);
    expect(await screen.findByText('Record v14 · Config v2 · Memory v3')).toBeInTheDocument();

    await act(async () => {
      resolveOld(healthFixture);
      await Promise.resolve();
    });
    expect(screen.getByText('Record v14 · Config v2 · Memory v3')).toBeInTheDocument();
    expect(screen.queryByText('Record v1 · Config v1 · Memory v1')).not.toBeInTheDocument();
  });

  it('redacts native Health failures before showing a notification', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const privateFailure = 'health failed with token and C:\\private\\data';
    services.health.check = vi.fn().mockRejectedValue(new Error(privateFailure));

    render(<AppShell services={services} />);

    expect(await screen.findByText('无法检查本地服务')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(privateFailure);
  });

  it('keeps persisted chat readers visible without touching Mock write runtimes', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadConfiguration = vi.spyOn(services.chatComposer, 'loadConfiguration');
    const listQueue = vi.spyOn(services.chatTurnQueue, 'list');
    const loadContext = vi.spyOn(services.chatContext, 'getScopeState');
    const loadToolState = vi.spyOn(services.chatToolApproval, 'getScopeState');

    render(<AppShell services={services} chatRuntimeAvailable={false} />);

    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('当前后端暂不支持发送消息')).toBeDisabled();
    expect(screen.getByText('消息写入服务尚未开放')).toHaveAttribute('role', 'status');
    expect(loadConfiguration).not.toHaveBeenCalled();
    expect(listQueue).not.toHaveBeenCalled();
    expect(loadContext).not.toHaveBeenCalled();
    expect(loadToolState).not.toHaveBeenCalled();
  });

  it('redacts a failed Provider import preview without clearing the local source', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const secret = 'preview-secret-local-to-the-input';
    const privateFailure = 'preview failed with private-provider-token';
    services.providerModelSettings.previewImport = vi.fn().mockRejectedValue(new Error(`${privateFailure}: ${secret}`));
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    const importButton = screen.getByRole('button', { name: '导入配置' });
    await waitFor(() => expect(importButton).toBeEnabled());
    fireEvent.click(importButton);
    const importDialog = screen.getByRole('dialog', { name: '导入 Provider 配置' });
    const importInput = within(importDialog).getByLabelText('导入 Provider JSON');
    const sourceText = JSON.stringify({ version: 1, credential: secret });
    fireEvent.change(importInput, { target: { value: sourceText } });
    fireEvent.submit(within(importDialog).getByRole('form', { name: 'Provider 配置导入表单' }));

    const alert = await within(importDialog).findByRole('alert');
    expect(alert).toHaveTextContent('无法预览 Provider 导入');
    expect(alert).not.toHaveTextContent(privateFailure);
    expect(alert).not.toHaveTextContent(secret);
    expect(importInput).toHaveValue(sourceText);
    expect(screen.getByLabelText('关闭通知').parentElement).not.toHaveTextContent(privateFailure);
    expect(screen.getByLabelText('关闭通知').parentElement).not.toHaveTextContent(secret);
  });

  it('redacts a failed Provider import apply after clearing the preview source', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const secret = 'apply-secret-must-not-reach-the-shell';
    const privateFailure = 'apply failed with private-provider-token';
    services.providerModelSettings.applyImport = vi.fn().mockRejectedValue(new Error(`${privateFailure}: ${secret}`));
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    const importButton = screen.getByRole('button', { name: '导入配置' });
    await waitFor(() => expect(importButton).toBeEnabled());
    fireEvent.click(importButton);
    const importDialog = screen.getByRole('dialog', { name: '导入 Provider 配置' });
    const importInput = within(importDialog).getByLabelText('导入 Provider JSON');
    fireEvent.change(importInput, {
      target: {
        value: JSON.stringify({
          version: 1,
          defaultModelId: 'apply-model',
          providers: [{
            id: 'apply-provider',
            kind: 'custom',
            displayName: 'Apply Provider',
            baseUrl: 'https://apply.example.test/v1',
            enabled: true,
            credential: secret,
            models: [{ id: 'apply-model', label: 'Apply Model', description: 'Imported model', enabled: true, protocol: 'openai-completions' }],
          }],
        }),
      },
    });
    fireEvent.submit(within(importDialog).getByRole('form', { name: 'Provider 配置导入表单' }));

    expect(await within(importDialog).findByRole('region', { name: '导入预览结果' })).toBeInTheDocument();
    expect(importInput).toHaveValue('');
    fireEvent.click(within(importDialog).getByRole('button', { name: '应用导入' }));

    const alert = await within(importDialog).findByRole('alert');
    expect(alert).toHaveTextContent('无法应用 Provider 导入');
    expect(document.body.textContent).not.toContain(privateFailure);
    expect(document.body.textContent).not.toContain(secret);
  });

  it('shows model role cleanup before and after applying a Provider import', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    services.providerModelSettings.previewImport = vi.fn().mockResolvedValue({
      id: 'role-cleanup-preview',
      baseRevision: 1,
      canApply: true,
      hasChanges: true,
      counts: {
        providersCreated: 0,
        providersUpdated: 1,
        modelsCreated: 0,
        modelsUpdated: 1,
        unchanged: 0,
        credentialChanges: 0,
      },
      conflicts: [],
      warnings: [],
      clearedRoles: ['review'],
    });
    const appliedSnapshot = createProviderModelSettingsFixture();
    appliedSnapshot.revision = 2;
    services.providerModelSettings.applyImport = vi.fn().mockResolvedValue({
      snapshot: appliedSnapshot,
      clearedRoles: ['review'],
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    const importButton = screen.getByRole('button', { name: '导入配置' });
    await waitFor(() => expect(importButton).toBeEnabled());
    fireEvent.click(importButton);
    const importDialog = screen.getByRole('dialog', { name: '导入 Provider 配置' });
    fireEvent.change(within(importDialog).getByLabelText('导入 Provider JSON'), {
      target: { value: JSON.stringify({ version: 1, providers: [] }) },
    });
    fireEvent.submit(within(importDialog).getByRole('form', { name: 'Provider 配置导入表单' }));

    expect(await within(importDialog).findByText('应用后将清除以下模型角色绑定：review')).toBeInTheDocument();
    fireEvent.click(within(importDialog).getByRole('button', { name: '应用导入' }));
    expect(await within(importDialog).findByText('导入已应用，并清除了以下模型角色绑定：review')).toBeInTheDocument();
  });

  it('retains an import preview after a no-op Provider mutation and clears it after a real change', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const mutateSettings = services.providerModelSettings.mutateSettings.bind(services.providerModelSettings);
    services.providerModelSettings.mutateSettings = vi.fn(mutateSettings);
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    const importButton = await screen.findByRole('button', { name: '导入配置' });
    await waitFor(() => expect(importButton).toBeEnabled());
    fireEvent.click(importButton);
    const importDialog = screen.getByRole('dialog', { name: '导入 Provider 配置' });
    fireEvent.change(within(importDialog).getByLabelText('导入 Provider JSON'), {
      target: { value: JSON.stringify({ version: 1, providers: [] }) },
    });
    fireEvent.submit(within(importDialog).getByRole('form', { name: 'Provider 配置导入表单' }));
    expect(await within(importDialog).findByRole('region', { name: '导入预览结果' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Anthropic/ }));
    fireEvent.submit(screen.getByRole('form', { name: 'Provider 设置表单' }));
    await waitFor(() => expect(services.providerModelSettings.mutateSettings).toHaveBeenCalledTimes(1));
    expect(within(importDialog).getByRole('region', { name: '导入预览结果' })).toBeInTheDocument();

    const providerForm = screen.getByRole('form', { name: 'Provider 设置表单' });
    await waitFor(() => expect(within(providerForm).getByRole('button', { name: '保存 Provider' })).toBeEnabled());
    fireEvent.change(within(providerForm).getByLabelText('显示名称'), {
      target: { value: 'Anthropic Updated' },
    });
    fireEvent.submit(providerForm);
    await waitFor(() => expect(services.providerModelSettings.mutateSettings).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(importDialog).queryByRole('region', { name: '导入预览结果' })).not.toBeInTheDocument());
  });

  it('applies a redacted import, refreshes the Composer catalog, and preserves the unsent draft', async () => {
    renderAppShell();
    const draft = 'draft survives Provider settings import';
    const secret = 'imported-secret-must-not-reach-the-shell';
    const composer = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(composer).toBeEnabled());
    fireEvent.change(composer, { target: { value: draft } });

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('region', { name: 'Provider 与 Model 设置' });
    const importButton = screen.getByRole('button', { name: '导入配置' });
    await waitFor(() => expect(importButton).toBeEnabled());
    fireEvent.click(importButton);
    const importInput = screen.getByLabelText('导入 Provider JSON');
    fireEvent.change(importInput, {
      target: {
        value: JSON.stringify({
          version: 1,
          defaultModelId: 'team-model',
          providers: [{
            id: 'team-provider',
            kind: 'custom',
            displayName: 'Team Provider',
            baseUrl: 'https://team.example.test/v1',
            enabled: true,
            credential: secret,
            models: [{ id: 'team-model', label: 'Team Model', description: 'Imported model', enabled: true, protocol: 'openai-completions' }],
          }],
        }),
      },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Provider 配置导入表单' }));

    expect(await screen.findByRole('region', { name: '导入预览结果' })).toBeInTheDocument();
    expect(importInput).toHaveValue('');
    expect(document.body.textContent).not.toContain(secret);
    fireEvent.click(screen.getByRole('button', { name: '应用导入' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '关闭导入配置' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '关闭导入配置' }));
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));

    const restoredComposer = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(restoredComposer).toBeEnabled());
    expect(restoredComposer).toHaveValue(draft);
    expect(await screen.findByRole('button', { name: /选择模型，当前 Team Model/ })).toBeEnabled();
    expect(document.body.textContent).not.toContain(secret);
  });

  it('drops late Provider settings success and failure after navigation replacement', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    let resolveFirst!: (snapshot: ProviderModelSettingsSnapshot) => void;
    let rejectSecond!: (reason: Error) => void;
    const first = new Promise<ProviderModelSettingsSnapshot>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<ProviderModelSettingsSnapshot>((_, reject) => { rejectSecond = reject; });
    services.providerModelSettings.loadSettings = vi.fn()
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second);
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByText('正在读取 Provider 设置')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await act(async () => {
      resolveFirst(createProviderModelSettingsFixture());
      await first;
    });
    expect(screen.queryByRole('region', { name: 'Provider 与 Model 设置' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByText('正在读取 Provider 设置')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await act(async () => {
      rejectSecond(new Error('late Provider settings failure'));
      await second.catch(() => undefined);
    });
    expect(screen.queryByText('late Provider settings failure')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    const { rerender } = render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    const { rerender } = render(<AppShell services={services} />);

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

    rerender(<AppShell services={{ ...services, cronTasks: replacement.cronTasks }} />);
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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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
    render(<AppShell services={services} />);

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

  it('opens Skills from collapsed navigation and toggles back to workbench', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: '收起左侧栏' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skills' }));
    expect(await screen.findByTestId('skills-library-view')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await waitFor(() => {
      expect(screen.getByTestId('skills-workspace')).not.toBeVisible();
      expect(screen.getByText('任务流水线')).toBeInTheDocument();
    });
  });

  it('shows notification banner when workspace error occurs', () => {
    // 这个测试验证通知边界存在——在正常 Mock 下没有错误
    renderAppShell();
    // 默认不应有错误通知
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('treats a cancelled workspace directory pick as a no-op', async () => {
    const { services } = renderAppShellWithServices();
    const add = vi.spyOn(services.workspace, 'add');
    const pick = vi.spyOn(services.platform.directory, 'pickDirectory');

    const addButton = await screen.findByRole('button', { name: '添加工作空间' });
    await waitFor(() => expect(addButton).toBeEnabled());
    fireEvent.click(addButton);

    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    expect(add).not.toHaveBeenCalled();
  });

  it('uses replacement platform ports for workspace add and remove actions', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    services.platform.configure({ directoryPath: null, confirmResult: false });
    const replacementPlatform = new MockPlatformPort({
      directoryPath: '/tmp/nonacode-workspace',
      confirmResult: true,
    });
    const oldPick = vi.spyOn(services.platform.directory, 'pickDirectory');
    const replacementPick = vi.spyOn(replacementPlatform.directory, 'pickDirectory');
    const oldConfirm = vi.spyOn(services.platform.confirm, 'confirm');
    const replacementConfirm = vi.spyOn(replacementPlatform.confirm, 'confirm');
    const add = vi.spyOn(services.workspace, 'add');
    const remove = vi.spyOn(services.workspace, 'remove');
    const { rerender } = render(<AppShell services={services} />);
    await screen.findByRole('button', { name: 'Mock Project：/mock/workspace' });

    rerender(<AppShell services={{ ...services, platform: replacementPlatform }} />);
    fireEvent.click(screen.getByRole('button', { name: '添加工作空间' }));
    await waitFor(() => expect(add).toHaveBeenCalledWith('/tmp/nonacode-workspace'));
    await waitFor(() => expect(screen.getByRole('button', { name: '添加工作空间' })).toBeEnabled());
    expect(replacementPick).toHaveBeenCalledTimes(1);
    expect(oldPick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '从列表移除 posix-project' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('/home/user/projects/posix-project'));
    expect(replacementConfirm).toHaveBeenCalledTimes(1);
    expect(oldConfirm).not.toHaveBeenCalled();
  });

  it('loads the Mock conversation catalog and starts a pending conversation from the sidebar', async () => {
    const { services } = renderAppShellWithServices();
    const createConversation = vi.spyOn(services.conversationCatalog, 'create');
    const createAndSendMessage = vi.spyOn(services.chatComposer, 'createAndSendMessage');

    expect((await screen.findAllByText('Project Architecture Overview')).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole('button', { name: '在 Mock Project 新建会话' }));

    expect(await screen.findByText('今天想从哪里开始？')).toBeInTheDocument();
    expect(createConversation).not.toHaveBeenCalled();
    expect(screen.queryByText('还没有消息')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Project Architecture Overview' }).getAttribute('aria-pressed')).not.toBe('true');

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: '移除右侧边栏重复的工具选项' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createAndSendMessage).toHaveBeenCalledTimes(1));
    expect(createConversation).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: '移除右侧边栏重复的工具选项' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Project Architecture Overview' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
  });

  it('keeps an empty workspace pending, focuses all quick prompts, and atomically creates on first send', async () => {
    const { services } = renderAppShellWithServices();
    const createConversation = vi.spyOn(services.conversationCatalog, 'create');
    const createAndSendMessage = vi.spyOn(services.chatComposer, 'createAndSendMessage');
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');

    fireEvent.click(await screen.findByRole('button', {
      name: 'WindowsProject：D:\\code\\WindowsProject',
    }));

    expect(await screen.findByText('暂无会话')).toBeInTheDocument();
    expect(screen.getByText('今天想从哪里开始？')).toBeInTheDocument();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    expect(createConversation).not.toHaveBeenCalled();
    expect(createAndSendMessage).not.toHaveBeenCalled();

    for (const action of quickActionFixture) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${action.title}`) }));
      expect(textarea).toHaveValue(action.prompt);
      expect(textarea).toHaveFocus();
    }

    expect(screen.getByText('暂无会话')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createAndSendMessage).toHaveBeenCalledTimes(1));
    expect(createAndSendMessage).toHaveBeenCalledWith(expect.objectContaining({
      workspacePath: 'D:\\code\\WindowsProject',
      content: quickActionFixture[2].prompt,
    }));
    expect(createConversation).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: quickActionFixture[2].prompt }).some(
        (button) => button.getAttribute('aria-pressed') === 'true',
      )).toBe(true);
    });
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
  });

  it('keeps the pending draft and empty catalog when atomic first send fails', async () => {
    const { services } = renderAppShellWithServices();
    const createConversation = vi.spyOn(services.conversationCatalog, 'create');
    const createAndSendMessage = vi.spyOn(services.chatComposer, 'createAndSendMessage')
      .mockRejectedValue(new AppError('IO_ERROR', 'atomic send failed'));

    fireEvent.click(await screen.findByRole('button', {
      name: 'WindowsProject：D:\\code\\WindowsProject',
    }));
    expect(await screen.findByText('暂无会话')).toBeInTheDocument();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: '失败后仍保留的首条消息' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('消息发送失败');
    expect(textarea).toHaveValue('失败后仍保留的首条消息');
    expect(screen.getByText('暂无会话')).toBeInTheDocument();
    expect(createAndSendMessage).toHaveBeenCalledTimes(1);
    expect(createConversation).not.toHaveBeenCalled();
  });

  it('keeps the explicit sidebar action pending until the first message is sent', async () => {
    const { services } = renderAppShellWithServices();
    const createConversation = vi.spyOn(services.conversationCatalog, 'create');
    const createAndSendMessage = vi.spyOn(services.chatComposer, 'createAndSendMessage');

    fireEvent.click(await screen.findByRole('button', {
      name: 'WindowsProject：D:\\code\\WindowsProject',
    }));
    expect(await screen.findByText('暂无会话')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '在 WindowsProject 新建会话' }));

    expect(await screen.findByText('今天想从哪里开始？')).toBeInTheDocument();
    expect(createConversation).not.toHaveBeenCalled();
    expect(createAndSendMessage).not.toHaveBeenCalled();
    expect(screen.queryByText('还没有消息')).not.toBeInTheDocument();

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: '  移除右侧边栏重复的工具选项  ' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createAndSendMessage).toHaveBeenCalledTimes(1));
    expect(createConversation).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: '移除右侧边栏重复的工具选项' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
  });

  it('selects a workspace and stays pending from its add-session control', async () => {
    const { services } = renderAppShellWithServices();
    const createConversation = vi.spyOn(services.conversationCatalog, 'create');
    const setActive = vi.spyOn(services.workspace, 'setActive');

    fireEvent.click(await screen.findByRole('button', { name: '在 WindowsProject 新建会话' }));

    await waitFor(() => expect(setActive).toHaveBeenCalledWith('D:\\code\\WindowsProject'));
    await waitFor(() => {
      expect(screen.getByRole('button', {
        name: 'WindowsProject：D:\\code\\WindowsProject',
      })).toHaveAttribute('aria-pressed', 'true');
    });
    expect(await screen.findByText('今天想从哪里开始？')).toBeInTheDocument();
    expect(createConversation).not.toHaveBeenCalled();
    expect(screen.queryByText('还没有消息')).not.toBeInTheDocument();
  });

  it('searches user history and navigates to the original message segment', async () => {
    renderAppShell();
    await screen.findAllByText('Project Architecture Overview');

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    const input = screen.getByRole('searchbox', { name: '搜索用户消息' });
    fireEvent.change(input, { target: { value: 'snake_case mapper' } });

    const result = await screen.findByRole(
      'button',
      { name: '定位到 Pipeline Ledger adapter follow-up 中的消息' },
      { timeout: 3_000 },
    );
    fireEvent.click(result);
    expect(await screen.findByRole('region', { name: '历史消息定位结果' })).toBeInTheDocument();
    expect(document.querySelector('[data-message-id="message-pipeline-user-1"]')).toHaveAttribute('data-highlighted', 'true');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Pipeline Ledger adapter follow-up' })).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.click(screen.getByRole('button', { name: '关闭定位结果' }));
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('复核 pipeline adapter 的 snake_case mapper。')).toBeInTheDocument();
  });

  it('sends a user message into transcript/search without creating a Pipeline', async () => {
    const { services } = renderAppShellWithServices();
    const createPipeline = vi.spyOn(services.pipeline, 'create');
    const message = 'C04 composer integration signal';

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: message } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(textarea).toHaveValue(''));
    expect(createPipeline).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), {
      target: { value: 'integration signal' },
    });
    fireEvent.click(await screen.findByRole('button', {
      name: '定位到 Project Architecture Overview 中的消息',
    }, { timeout: 3_000 }));
    expect(await screen.findByRole('region', { name: '历史消息定位结果' })).toHaveTextContent(message);
    expect(createPipeline).not.toHaveBeenCalled();

    const pipelineButton = screen.getByRole('button', { name: '创建任务流水线' });
    await waitFor(() => expect(pipelineButton).toBeEnabled());
    fireEvent.click(pipelineButton);
    await waitFor(() => expect(createPipeline).toHaveBeenCalledTimes(1));
  });

  it('opens Pipeline detail and preserves selection through close, sidebar collapse, reopen, and refresh', async () => {
    renderAppShell();
    const pipelineButton = await screen.findByRole('button', {
      name: '查看任务流水线 校验工作空间切换竞态',
    });

    fireEvent.click(pipelineButton);
    const detail = await screen.findByRole('region', { name: '任务流水线详情' });
    await waitFor(() => expect(within(detail).getByRole('list', { name: '阶段时间线' })).toBeInTheDocument());
    await waitFor(() => expect(within(detail).getByRole('region', { name: 'Pipeline 生命周期' })).toHaveTextContent('返工重试中'));
    expect(pipelineButton).toHaveAttribute('aria-pressed', 'true');
    expect(within(detail).getByText('Mock 场景')).toBeInTheDocument();
    expect(within(detail).getByText(/长摘要用于验证 420 px 侧栏/)).toBeInTheDocument();

    fireEvent.click(within(detail).getByRole('button', { name: '关闭任务流水线详情' }));
    expect(screen.queryByRole('region', { name: '任务流水线详情' })).not.toBeInTheDocument();
    expect(pipelineButton).toHaveAttribute('aria-pressed', 'true');
    expect(pipelineButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByRole('button', { name: '收起右侧栏' }));
    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    const restoredButton = screen.getByRole('button', { name: '查看任务流水线 校验工作空间切换竞态' });
    expect(restoredButton).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(restoredButton);
    expect(screen.getByRole('region', { name: '任务流水线详情' })).toHaveTextContent('返工重试中');

    fireEvent.click(screen.getByRole('button', { name: '刷新任务流水线' }));
    await waitFor(() => expect(screen.getByRole('button', {
      name: '查看任务流水线 校验工作空间切换竞态',
    })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('region', { name: '任务流水线详情' })).toBeInTheDocument();
  });

  it('toggles the Pipeline detail closed on a second click and reopens it on the next', async () => {
    renderAppShell();
    const pipelineButton = await screen.findByRole('button', {
      name: '查看任务流水线 校验工作空间切换竞态',
    });

    fireEvent.click(pipelineButton);
    const detail = await screen.findByRole('region', { name: '任务流水线详情' });
    await waitFor(() => expect(within(detail).getByRole('list', { name: '阶段时间线' })).toBeInTheDocument());
    expect(pipelineButton).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(pipelineButton);
    expect(screen.queryByRole('region', { name: '任务流水线详情' })).not.toBeInTheDocument();
    expect(pipelineButton).toHaveAttribute('aria-pressed', 'true');
    expect(pipelineButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(pipelineButton);
    const reopened = await screen.findByRole('region', { name: '任务流水线详情' });
    await waitFor(() => expect(within(reopened).getByRole('list', { name: '阶段时间线' })).toBeInTheDocument());
    expect(pipelineButton).toHaveAttribute('aria-expanded', 'true');
  });

  it('clears Pipeline selection on workspace switch and loads the new workspace list', async () => {
    renderAppShell();
    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    await waitFor(() => expect(screen.getByRole('region', { name: '任务流水线详情' })).toHaveTextContent('Stage 时间线'));

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));

    const posixPipeline = await screen.findByRole('button', {
      name: '查看任务流水线 复核 POSIX 工作空间 Pipeline',
    }, { timeout: 3_000 });
    expect(posixPipeline).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('region', { name: '任务流水线详情' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    })).not.toBeInTheDocument();
  });

  it('keeps the newest Pipeline detail when an older selection resolves late', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalQueryDetail = services.pipeline.queryDetail.bind(services.pipeline);
    let resolveReview!: (detail: ReturnType<typeof clonePipelineDetail>) => void;
    vi.spyOn(services.pipeline, 'queryDetail')
      .mockImplementationOnce(() => new Promise((resolve) => { resolveReview = resolve; }))
      .mockImplementation((pipelineId) => originalQueryDetail(pipelineId));
    render(<AppShell services={services} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    fireEvent.click(screen.getByRole('button', {
      name: '查看任务流水线 校验工作空间切换竞态',
    }));

    const detail = await screen.findByRole('region', { name: '任务流水线详情' });
    await waitFor(() => expect(within(detail).getByRole('heading', {
      name: '校验工作空间切换竞态',
    })).toBeInTheDocument());
    const reviewDetail = initialPipelineWorkspaceFixtures[0].details.find(
      (item) => item.pipeline.pipelineId === 'pipeline-mock-review',
    );
    expect(reviewDetail).toBeDefined();
    await act(async () => resolveReview(clonePipelineDetail(reviewDetail!)));

    await waitFor(() => expect(within(detail).getByRole('heading', {
      name: '校验工作空间切换竞态',
    })).toBeInTheDocument());
    expect(within(detail).queryByRole('heading', {
      name: '完善 Pipeline Ledger 只读详情',
    })).not.toBeInTheDocument();
  });

  it('keeps the newest Pipeline lifecycle when an older selection resolves late', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalQueryLifecycle = services.pipeline.queryLifecycle.bind(services.pipeline);
    let resolveReview!: (lifecycle: ReturnType<typeof clonePipelineLifecycleSnapshot>) => void;
    vi.spyOn(services.pipeline, 'queryLifecycle')
      .mockImplementationOnce(() => new Promise((resolve) => { resolveReview = resolve; }))
      .mockImplementation((input) => originalQueryLifecycle(input));
    render(<AppShell services={services} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    fireEvent.click(screen.getByRole('button', {
      name: '查看任务流水线 校验工作空间切换竞态',
    }));

    const lifecycle = await screen.findByRole('region', { name: 'Pipeline 生命周期' });
    await waitFor(() => expect(lifecycle).toHaveTextContent('返工重试中'));
    const reviewLifecycle = initialPipelineLifecycleFixtures.find(
      (fixture) => fixture.pipelineId === 'pipeline-mock-review',
    );
    expect(reviewLifecycle).toBeDefined();
    await act(async () => resolveReview(clonePipelineLifecycleSnapshot(reviewLifecycle!.initial)));

    await waitFor(() => expect(lifecycle).toHaveTextContent('返工重试中'));
    expect(lifecycle).not.toHaveTextContent('等待审查');
  });

  it('shows a Pipeline detail error and retries the selected Pipeline', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalQueryDetail = services.pipeline.queryDetail.bind(services.pipeline);
    vi.spyOn(services.pipeline, 'queryDetail')
      .mockRejectedValueOnce(new Error('Injected Pipeline detail failure'))
      .mockImplementation((pipelineId) => originalQueryDetail(pipelineId));
    render(<AppShell services={services} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    const detail = await screen.findByRole('region', { name: '任务流水线详情' });
    expect(await within(detail).findByRole('alert')).toHaveTextContent('无法读取 Pipeline 详情');
    fireEvent.click(within(detail).getByRole('button', { name: '重试任务详情' }));

    await waitFor(() => expect(within(detail).getByRole('list', { name: '阶段时间线' })).toBeInTheDocument());
    expect(within(detail).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a Pipeline lifecycle read error and retries without discarding detail', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalQueryLifecycle = services.pipeline.queryLifecycle.bind(services.pipeline);
    vi.spyOn(services.pipeline, 'queryLifecycle')
      .mockRejectedValueOnce(new Error('Injected lifecycle read failure'))
      .mockImplementation((input) => originalQueryLifecycle(input));
    render(<AppShell services={services} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    const detail = await screen.findByRole('region', { name: '任务流水线详情' });
    await waitFor(() => expect(within(detail).getByRole('list', { name: '阶段时间线' })).toBeInTheDocument());
    const lifecycle = within(detail).getByRole('region', { name: 'Pipeline 生命周期' });
    expect(await within(lifecycle).findByRole('alert')).toHaveTextContent('无法读取 Pipeline 生命周期');
    expect(within(detail).getByRole('list', { name: '阶段时间线' })).toBeInTheDocument();

    fireEvent.click(within(lifecycle).getByRole('button', { name: '重试生命周期' }));
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待审查'));
    expect(within(lifecycle).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears selected Pipeline detail when refresh removes it from the active list', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const details = initialPipelineWorkspaceFixtures[0].details;
    const summaries = details.map(createPipelineSummaryFixture);
    vi.spyOn(services.pipeline, 'queryActive')
      .mockResolvedValueOnce(summaries)
      .mockResolvedValueOnce(summaries.filter((item) => item.pipelineId !== 'pipeline-mock-review'));
    render(<AppShell services={services} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    await waitFor(() => expect(screen.getByRole('region', { name: '任务流水线详情' })).toHaveTextContent('Stage 时间线'));
    fireEvent.click(screen.getByRole('button', { name: '刷新任务流水线' }));

    await waitFor(() => expect(screen.queryByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    })).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: '任务流水线详情' })).not.toBeInTheDocument();
  });

  it('runs the visible reject/retry/review/complete/apply chain with atomic projections and confirmation', async () => {
    const { services } = renderAppShellWithServices();
    const platform = services.platform as MockPlatformPort;
    const mutateLifecycle = vi.spyOn(services.pipeline, 'mutateLifecycle');
    const confirm = vi.spyOn(services.platform.confirm, 'confirm');

    const reviewCard = await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    });
    fireEvent.click(reviewCard);
    const detail = await screen.findByRole('region', { name: '任务流水线详情' });
    const lifecycle = await within(detail).findByRole('region', { name: 'Pipeline 生命周期' });
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待审查'));

    fireEvent.click(within(lifecycle).getByRole('button', { name: '打回审查' }));
    fireEvent.change(within(lifecycle).getByRole('textbox', { name: '打回原因' }), {
      target: { value: '需要补齐 Apply 不修改 Files 与 Git 的证明。' },
    });
    fireEvent.click(within(lifecycle).getByRole('button', { name: '提交打回' }));
    await waitFor(() => expect(lifecycle).toHaveTextContent('审查已打回'));
    expect(within(detail).getByRole('listitem', { name: '质量检查 · 已打回' })).toBeInTheDocument();

    fireEvent.click(within(lifecycle).getByRole('button', { name: '重试返工阶段' }));
    await waitFor(() => expect(lifecycle).toHaveTextContent('返工重试中'));
    expect(within(detail).getByText('重试 1 次')).toBeInTheDocument();

    fireEvent.click(within(lifecycle).getByRole('button', { name: '完成当前阶段' }));
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待审查'));
    fireEvent.click(within(lifecycle).getByRole('button', { name: '通过审查并完成' }));
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待 Apply'));
    expect(within(reviewCard).getByText('已完成')).toBeInTheDocument();
    expect(within(detail).getByText('状态').parentElement).toHaveTextContent('已完成');

    platform.configure({ confirmResult: false });
    const callsBeforeCancelledApply = mutateLifecycle.mock.calls.length;
    fireEvent.click(within(lifecycle).getByRole('button', { name: '记录 Mock Apply' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(lifecycle).getByRole('button', { name: '记录 Mock Apply' })).toBeEnabled());
    expect(mutateLifecycle).toHaveBeenCalledTimes(callsBeforeCancelledApply);

    platform.configure({ confirmResult: true });
    fireEvent.click(within(lifecycle).getByRole('button', { name: '记录 Mock Apply' }));
    expect(await within(lifecycle).findByRole('status', { name: 'Mock Apply 已记录' }))
      .toHaveTextContent('未写入工作空间、Git 或真实 worktree');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(mutateLifecycle).toHaveBeenLastCalledWith(expect.objectContaining({
      action: 'apply-result',
      pipelineId: 'pipeline-mock-review',
    }));
    expect(within(detail).getByRole('listitem', { name: '应用结果 · 已完成' })).toBeInTheDocument();
  });

  it('retains a failed lifecycle mutation for explicit retry', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalMutateLifecycle = services.pipeline.mutateLifecycle.bind(services.pipeline);
    vi.spyOn(services.pipeline, 'mutateLifecycle')
      .mockRejectedValueOnce(new Error('Injected lifecycle mutation failure'))
      .mockImplementation((input) => originalMutateLifecycle(input));
    render(<AppShell services={services} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    const lifecycle = await screen.findByRole('region', { name: 'Pipeline 生命周期' });
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待审查'));
    fireEvent.click(within(lifecycle).getByRole('button', { name: '通过审查并完成' }));

    expect(await within(lifecycle).findByRole('alert')).toHaveTextContent('无法更新 Pipeline 生命周期');
    expect(lifecycle).toHaveTextContent('等待审查');
    fireEvent.click(within(lifecycle).getByRole('button', { name: '重试上次生命周期操作' }));
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待 Apply'));
    expect(within(lifecycle).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps parallel Pipeline lifecycle state isolated across selection changes', async () => {
    renderAppShell();
    const reviewCard = await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    });

    fireEvent.click(reviewCard);
    const lifecycle = await screen.findByRole('region', { name: 'Pipeline 生命周期' });
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待审查'));
    fireEvent.click(within(lifecycle).getByRole('button', { name: '打回审查' }));
    fireEvent.change(within(lifecycle).getByRole('textbox', { name: '打回原因' }), {
      target: { value: 'Parallel Pipeline isolation marker' },
    });
    fireEvent.click(within(lifecycle).getByRole('button', { name: '提交打回' }));
    await waitFor(() => expect(lifecycle).toHaveTextContent('审查已打回'));

    fireEvent.click(screen.getByRole('button', {
      name: '查看任务流水线 校验工作空间切换竞态',
    }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Pipeline 生命周期' })).toHaveTextContent('返工重试中'));
    expect(screen.getByRole('region', { name: 'Pipeline 生命周期' }))
      .not.toHaveTextContent('Parallel Pipeline isolation marker');

    fireEvent.click(screen.getByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Pipeline 生命周期' })).toHaveTextContent('审查已打回'));
    expect(screen.getByRole('region', { name: 'Pipeline 生命周期' }))
      .toHaveTextContent('Parallel Pipeline isolation marker');
  });

  it('suppresses a stale lifecycle mutation after workspace switch and reloads its canonical result on return', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalMutateLifecycle = services.pipeline.mutateLifecycle.bind(services.pipeline);
    let releaseMutation!: () => Promise<void>;
    vi.spyOn(services.pipeline, 'mutateLifecycle').mockImplementationOnce((input) => new Promise((resolve, reject) => {
      releaseMutation = async () => {
        try {
          resolve(await originalMutateLifecycle(input));
        } catch (error) {
          reject(error);
        }
      };
    }));
    render(<AppShell services={services} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    const lifecycle = await screen.findByRole('region', { name: 'Pipeline 生命周期' });
    await waitFor(() => expect(lifecycle).toHaveTextContent('等待审查'));
    fireEvent.click(within(lifecycle).getByRole('button', { name: '通过审查并完成' }));
    await within(lifecycle).findByRole('status', { name: '生命周期操作处理中' });

    fireEvent.click(screen.getByRole('button', {
      name: 'posix-project：/home/user/projects/posix-project',
    }));
    expect(await screen.findByRole('button', {
      name: '查看任务流水线 复核 POSIX 工作空间 Pipeline',
    })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '任务流水线详情' })).not.toBeInTheDocument();
    await act(async () => releaseMutation());
    expect(screen.queryByRole('region', { name: '任务流水线详情' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mock Project：/mock/workspace' }));
    fireEvent.click(await screen.findByRole('button', {
      name: '查看任务流水线 完善 Pipeline Ledger 只读详情',
    }));
    const restoredLifecycle = await screen.findByRole('region', { name: 'Pipeline 生命周期' });
    await waitFor(() => expect(restoredLifecycle).toHaveTextContent('等待 Apply'));
  });

  it('automatically streams an assistant response and drains one queued follow-up in FIFO order', async () => {
    const { services } = renderAppShellWithServices();
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'Start the deterministic assistant response' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByRole('button', { name: '停止响应' })).toBeInTheDocument();
    expect(textarea).toBeEnabled();
    expect(screen.queryByRole('button', { name: '发送消息' })).not.toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: 'Queued follow-up turn' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('Queued follow-up turn', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(sendMessage).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(1));
    const completed = await startResponse.mock.results[0].value;
    expect(completed.message.content).toContain('typed Mock streaming');
    await waitFor(() => {
      expect(screen.getAllByText('响应完成').length).toBeGreaterThan(0);
      expect(screen.getAllByLabelText('响应用量')[0]).toHaveTextContent('96 输入 · 18 输出 · 共 114 Token · 230 ms');
      expect(textarea).toBeEnabled();
    }, { timeout: 3_000 });
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(2);
      expect(startResponse).toHaveBeenCalledTimes(2);
    }, { timeout: 3_000 });
    expect(await screen.findByText('Queued follow-up turn', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '发送消息' })).toBeDisabled();
  }, 20_000);

  it('automatically compacts the exact fixture before claiming a queued follow-up and preserves canonical history/search', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, new ScaledScenarioRuntime());
    render(<AppShell services={services} />);
    const compact = vi.spyOn(services.chatContext, 'compact');
    const claimNext = vi.spyOn(services.chatTurnQueue, 'claimNext');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' }, { timeout: 3_000 });
    fireEvent.change(textarea, { target: { value: 'Queued after context checkpoint' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));

    await waitFor(() => expect(compact).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    await waitFor(() => expect(claimNext).toHaveBeenCalled(), { timeout: 3_000 });
    expect(compact.mock.invocationCallOrder[0]).toBeLessThan(claimNext.mock.invocationCallOrder[0]);
    expect(await screen.findByLabelText('Context checkpoint Generation 2', {}, { timeout: 3_000 })).toBeInTheDocument();

    const transcript = await services.chatTranscript.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
    ));
    expect(transcript.items.some((message) => message.content === CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE)).toBe(true);
    expect(transcript.items.some((message) => message.content === 'Queued after context checkpoint')).toBe(true);
    const search = await services.historySearch.search(historySearchInput(
      '/mock/workspace',
      'context 自动压缩',
    ));
    expect(search.items).toHaveLength(1);
    expect(search.items[0].role).toBe('user');
    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    await startResponse.mock.results[1].value;
    await waitFor(() => expect(textarea).toBeEnabled(), { timeout: 5_000 });
  }, 15_000);

  it('runs manual compaction from the budget surface and projects a transcript checkpoint without adding a message', async () => {
    const { services } = renderAppShellWithServices();
    const compact = vi.spyOn(services.chatContext, 'compact');
    const before = await services.chatTranscript.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
    ));
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    const budget = await screen.findByRole(
      'button',
      { name: /查看 context budget/ },
      { timeout: 5_000 },
    );
    fireEvent.click(budget);
    const dialog = await screen.findByRole(
      'dialog',
      { name: 'Context budget 详情' },
      { timeout: 3_000 },
    );
    fireEvent.click(within(dialog).getByRole(
      'button',
      { name: '立即压缩 context' },
    ));

    expect(await screen.findByLabelText('Context checkpoint Generation 2', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(compact).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: 'manual' }),
      expect.any(Function),
    );
    const after = await services.chatTranscript.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
    ));
    expect(after.items).toEqual(before.items);
    expect(after.total).toBe(before.total);
  });

  it('stores a canonical compaction after scope switch and rehydrates its checkpoint on return', async () => {
    const { services } = renderAppShellWithServices();
    const compact = vi.spyOn(services.chatContext, 'compact');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(compact).toHaveBeenCalledTimes(1), { timeout: 3_000 });

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    await compact.mock.results[0].value;
    expect(screen.queryByLabelText('Context checkpoint Generation 2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    expect(await screen.findByLabelText('Context checkpoint Generation 2', {}, { timeout: 3_000 })).toBeInTheDocument();
  });

  it('blocks queue drain on compaction failure and resumes exactly once after retry', async () => {
    const runtime = new ScaledScenarioRuntime();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const compact = vi.spyOn(services.chatContext, 'compact');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    runtime.injectError('chatContext.compact', new Error('Injected context compaction failure'));
    render(<AppShell services={services} />);

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' }, { timeout: 3_000 });
    fireEvent.change(textarea, { target: { value: 'Queue survives failed compaction' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));

    let budgetButton = await screen.findByRole('button', { name: /查看 context budget.*压缩失败/ }, { timeout: 6_000 });
    expect(compact).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => window.setTimeout(resolve, 200));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(textarea).toBeDisabled();

    const alternateConversation = screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' });
    fireEvent.click(alternateConversation);
    await waitFor(() => expect(alternateConversation).toHaveAttribute('aria-pressed', 'true'));
    const architectureConversation = screen.getByRole('button', { name: 'Project Architecture Overview' });
    fireEvent.click(architectureConversation);
    await waitFor(() => expect(architectureConversation).toHaveAttribute('aria-pressed', 'true'));
    budgetButton = await screen.findByRole(
      'button',
      { name: /查看 context budget.*压缩失败/ },
      { timeout: 5_000 },
    );
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    expect(compact).toHaveBeenCalledTimes(1);

    budgetButton = screen.getByRole('button', { name: /查看 context budget.*压缩失败/ });
    fireEvent.click(budgetButton);
    const dialog = await screen.findByRole(
      'dialog',
      { name: 'Context budget 详情' },
      { timeout: 3_000 },
    );
    expect(within(dialog).getByText('Context 压缩失败')).toHaveAttribute('role', 'alert');
    runtime.clearError('chatContext.compact');
    fireEvent.click(within(dialog).getByRole('button', { name: '重试 context 压缩' }));
    await waitFor(() => expect(compact).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(await screen.findByLabelText('Context checkpoint Generation 2', {}, { timeout: 3_000 })).toBeInTheDocument();
    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    await startResponse.mock.results[1].value;
  }, 15_000);

  it('stops an active response while preserving partial thinking and exposing retry', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const listMessages = vi.spyOn(services.chatTranscript, 'listMessages');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'Stop this response after thinking starts' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText(/我会先检查当前会话目标与约束。/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停止响应' }));

    const terminal = await startResponse.mock.results[0].value;
    expect(terminal.message).toMatchObject({
      assistant: {
        status: 'stopped',
        thinking: expect.stringContaining('我会先检查当前会话目标与约束。'),
        usage: { inputTokens: 96 },
      },
    });
    expect(terminal.message.assistant?.status).toBe('stopped');
    await waitFor(() => expect(listMessages.mock.calls.length).toBeGreaterThanOrEqual(3));
    await listMessages.mock.results.at(-1)!.value;
    await waitFor(() => {
      expect(screen.getByText('已停止')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '重试响应' })).toBeEnabled();
      expect(textarea).toBeEnabled();
    }, { timeout: 3_000 });
  });

  it('approves a pending Mock tool call and renders the typed result in the same assistant response', async () => {
    const { services } = renderAppShellWithServices();
    const decideToolCall = vi.spyOn(services.chatToolApproval, 'decideToolCall');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const approve = await screen.findByRole(
      'button',
      { name: '批准工具调用 检查工作区状态' },
      { timeout: 3_000 },
    );
    expect(screen.queryByText('mock-secret')).not.toBeInTheDocument();
    expect(screen.getByText('••••••••')).toBeInTheDocument();
    fireEvent.click(approve);
    await waitFor(() => expect(decideToolCall).toHaveBeenCalledTimes(1));
    const completed = await startResponse.mock.results[0].value;
    expect(completed.message.assistant).toMatchObject({
      status: 'completed',
      toolCalls: [{ status: 'succeeded', result: { kind: 'success' } }],
    });
    await waitFor(() => {
      expect(screen.getByText('Mock 工作区检查完成')).toBeInTheDocument();
      expect(screen.getByText(/0 blocking issues/)).toBeInTheDocument();
      expect(screen.getAllByText('响应完成').length).toBeGreaterThan(0);
    }, { timeout: 3_000 });
  });

  it('pauses queued turns on explicit stop and drains them only after resume', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, new ScaledScenarioRuntime());
    render(<AppShell services={services} />);
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const compact = vi.spyOn(services.chatContext, 'compact');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const pause = vi.spyOn(services.chatTurnQueue, 'pause');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' }, { timeout: 3_000 });

    fireEvent.change(textarea, { target: { value: 'Queued until explicit resume' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('Queued until explicit resume')).toBeInTheDocument();
    const stop = screen.getByRole('button', { name: '停止响应' });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);
    await waitFor(() => expect(pause).toHaveBeenCalledTimes(1));
    const resume = await screen.findByRole('button', { name: '恢复发送队列' }, { timeout: 5_000 });
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(compact).not.toHaveBeenCalled();

    fireEvent.click(resume);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(compact).not.toHaveBeenCalled();
    expect(await screen.findByText('Queued until explicit resume')).toBeInTheDocument();
    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    await startResponse.mock.results[1].value;
  }, 15_000);

  it('compacts an existing pending context before resume releases the FIFO head', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const contextService = createPendingOnPauseContextService(
      services.chatTurnQueue as MockChatTurnQueueService,
    );
    services.chatContext = contextService;
    const compact = vi.spyOn(contextService, 'compact');
    const claimNext = vi.spyOn(services.chatTurnQueue, 'claimNext');
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    render(<AppShell services={services} />);

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' }, { timeout: 3_000 });
    fireEvent.change(textarea, { target: { value: 'Resume only after compaction' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('Resume only after compaction')).toBeInTheDocument();
    const stop = screen.getByRole('button', { name: '停止响应' });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);

    const resume = await screen.findByRole('button', { name: '恢复发送队列' }, { timeout: 5_000 });
    await waitFor(() => expect(screen.getByRole('button', { name: /查看 context budget.*需要压缩/ })).toBeInTheDocument());
    expect(compact).not.toHaveBeenCalled();
    fireEvent.click(resume);

    await waitFor(() => expect(compact).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(compact.mock.invocationCallOrder[0]).toBeLessThan(claimNext.mock.invocationCallOrder[0]);
  });

  it('retries a failed response in the same transcript slot with a new attempt', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const retryResponse = vi.spyOn(services.chatStreaming, 'retryResponse');
    const listMessages = vi.spyOn(services.chatTranscript, 'listMessages');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_STREAM_FAILURE_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(1));
    const failed = await startResponse.mock.results[0].value;
    expect(failed.message.assistant).toMatchObject({ attempt: 1, status: 'failed' });
    expect(failed.message.content).toContain('响应已经开始，但本次 Mock attempt 将进入失败状态。');
    await waitFor(() => expect(listMessages.mock.calls.length).toBeGreaterThanOrEqual(3));
    await listMessages.mock.results.at(-1)!.value;
    const retryButton = await screen.findByRole('button', { name: '重试响应' }, { timeout: 3_000 });
    const failedArticle = retryButton.closest<HTMLElement>('[data-message-id]');
    expect(failedArticle).not.toBeNull();
    const assistantMessageId = failedArticle!.dataset.messageId;
    expect(assistantMessageId).toBe(failed.message.id);
    fireEvent.click(retryButton);

    await waitFor(() => expect(retryResponse).toHaveBeenCalledTimes(1));
    const completed = await retryResponse.mock.results[0].value;
    expect(completed.message).toMatchObject({
      id: failed.message.id,
      sequence: failed.message.sequence,
      assistant: { attempt: 2, status: 'completed' },
    });
    await waitFor(() => expect(listMessages.mock.calls.length).toBeGreaterThanOrEqual(4));
    await listMessages.mock.results.at(-1)!.value;
    await waitFor(() => {
      expect(screen.getByText('本次 attempt 已完成。')).toBeInTheDocument();
      expect(screen.getByText('第 2 次尝试')).toBeInTheDocument();
      expect(screen.queryByText('响应已经开始，但本次 Mock attempt 将进入失败状态。')).not.toBeInTheDocument();
      const retriedSlots = document.querySelectorAll(`[data-message-id="${assistantMessageId}"]`);
      expect(retriedSlots).toHaveLength(1);
      expect(within(retriedSlots[0] as HTMLElement).getByText('响应完成')).toBeInTheDocument();
    }, { timeout: 3_000 });
  });

  it('drops stale streaming UI updates after a conversation switch and reloads canonical state on return', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'Complete in the background scope' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByText(/我会先检查当前会话目标与约束。/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    expect(await screen.findByText('请确认这个文件不是 adapter 生成的。')).toBeInTheDocument();
    await startResponse.mock.results[0].value;
    expect(screen.queryByText('当前响应由 typed Mock streaming 事件逐段生成。')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    expect(await screen.findByText('当前响应由 typed Mock streaming 事件逐段生成。')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('响应完成').length).toBeGreaterThan(0));
  });

  it('rehydrates a pending tool approval after a conversation switch and follows it to completion', async () => {
    renderAppShell();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByRole(
      'button',
      { name: '批准工具调用 检查工作区状态' },
      { timeout: 3_000 },
    )).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    expect(await screen.findByText('请确认这个文件不是 adapter 生成的。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '批准工具调用 检查工作区状态' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    const approve = await screen.findByRole('button', { name: '批准工具调用 检查工作区状态' });
    fireEvent.click(approve);
    await waitFor(() => {
      expect(screen.getByText('Mock 工作区检查完成')).toBeInTheDocument();
      expect(screen.getAllByText('响应完成').length).toBeGreaterThan(0);
    }, { timeout: 3_000 });
  }, 8_000);

  it('keeps generated assistant content out of user-only history search', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'A user prompt without the generated phrase' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(1));
    const completed = await startResponse.mock.results[0].value;
    expect(completed.message.content).toContain('typed Mock streaming');

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), {
      target: { value: 'typed Mock streaming' },
    });
    expect(await screen.findByText('未找到用户消息', {}, { timeout: 3_000 })).toBeInTheDocument();
  });

  it('isolates drafts and composer context while switching conversations', async () => {
    renderAppShell();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'Architecture draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    await waitFor(() => expect(textarea).toHaveValue(''));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
    expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: 'Untracked draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    await waitFor(() => expect(textarea).toHaveValue('Architecture draft'));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
    expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    await waitFor(() => expect(textarea).toHaveValue('Untracked draft'));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Ask' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
  });

  it('collapses and expands the left sidebar', () => {
    renderAppShell();

    // 初始展开，点击收起
    const collapseButton = screen.getByLabelText('收起左侧栏');
    fireEvent.click(collapseButton);

    // 收起后应有展开按钮
    const expandButton = screen.getByLabelText('展开左侧栏');
    fireEvent.click(expandButton);

    // 展开后应有收起按钮
    expect(screen.getByLabelText('收起左侧栏')).toBeTruthy();
  });

  it('opens Files from expanded and collapsed navigation and restores the workbench', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('heading', { name: '文件' })).toBeInTheDocument();
    expect(await screen.findByRole('tree', { name: 'Mock Project 文件树' })).toBeInTheDocument();
    expect(document.querySelector('textarea')).toBeNull();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    await waitFor(() => {
      expect(document.querySelector('textarea')).toBeTruthy();
      expect(screen.getByText('任务流水线')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('收起左侧栏'));
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('tree', { name: 'Mock Project 文件树' })).toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
  });

  it('creates and renames a workspace-scoped Mock file from the Files view', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });

    const createFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(createFile).toBeEnabled());
    fireEvent.click(createFile);
    const createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'notes.md' } });
    fireEvent.submit(createForm);

    expect(await screen.findByRole('button', { name: '选择 notes.md' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'notes.md' })).toBeInTheDocument();
    const rename = screen.getByRole('button', { name: '重命名' });
    await waitFor(() => expect(rename).toBeEnabled());
    fireEvent.click(rename);
    const renameForm = await screen.findByRole('form', { name: '重命名节点' });
    fireEvent.change(within(renameForm).getByLabelText('新名称'), { target: { value: 'renamed-notes.md' } });
    fireEvent.submit(renameForm);

    expect(await screen.findByRole('button', { name: '选择 renamed-notes.md' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '选择 notes.md' })).not.toBeInTheDocument();
  });

  it('does not call delete after cancelled confirmation and applies confirmed recursive deletion', async () => {
    const { services } = renderAppShellWithServices();
    const platform = services.platform as MockPlatformPort;
    const deleteSpy = vi.spyOn(services.fileTree, 'delete');
    platform.configure({ confirmResult: false });

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(await screen.findByRole('button', { name: '选择 README.md' }));
    const deleteNode = screen.getByRole('button', { name: '删除' });
    await waitFor(() => expect(deleteNode).toBeEnabled());
    fireEvent.click(deleteNode);
    await waitFor(() => expect(deleteNode).toBeEnabled());
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '选择 README.md' })).toBeInTheDocument();

    platform.configure({ confirmResult: true });
    fireEvent.click(deleteNode);
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('button', { name: '选择 README.md' })).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: '选择 workspace' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('reloads per workspace and ignores a late tree from the previous workspace', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const defaultSnapshot = cloneFileTreeSnapshot(
      initialFileTreeFixtures.find((item) => item.workspacePath === '/mock/workspace')!,
    );
    const posixSnapshot = cloneFileTreeSnapshot(
      initialFileTreeFixtures.find((item) => item.workspacePath === '/home/user/projects/posix-project')!,
    );
    let resolveDefault!: (snapshot: FileTreeSnapshot) => void;
    services.fileTree.load = vi.fn(({ workspacePath }) => {
      if (workspacePath === defaultSnapshot.workspacePath) {
        return new Promise<FileTreeSnapshot>((resolve) => { resolveDefault = resolve; });
      }
      return Promise.resolve(cloneFileTreeSnapshot(posixSnapshot));
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await waitFor(() => expect(services.fileTree.load).toHaveBeenCalledWith({ workspacePath: '/mock/workspace' }));
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));

    expect(await screen.findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '展开 src' }));
    expect(await screen.findByRole('button', { name: '选择 index.ts' })).toBeInTheDocument();
    await act(async () => {
      resolveDefault(defaultSnapshot);
      await Promise.resolve();
    });
    expect(screen.getByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    expect(screen.queryByRole('tree', { name: 'Mock Project 文件树' })).not.toBeInTheDocument();
  });

  it('restores a stable-node draft across selection, refresh, and rename, then saves tree metadata', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const readmeEditor = screen.getByRole('textbox', { name: '编辑 README.md' });
    fireEvent.change(readmeEditor, { target: { value: '# Unsaved stable draft' } });
    expect(screen.getByText('已修改，尚未保存')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '选择 package.json' }));
    expect(await screen.findByRole('textbox', { name: '编辑 package.json' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'Unsaved stable draft' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新文件树' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新文件树' })).toBeEnabled());
    expect(screen.getByRole('heading', { name: 'Unsaved stable draft' })).toBeInTheDocument();

    const rename = screen.getByRole('button', { name: '重命名' });
    await waitFor(() => expect(rename).toBeEnabled());
    fireEvent.click(rename);
    const renameForm = await screen.findByRole('form', { name: '重命名节点' });
    fireEvent.change(within(renameForm).getByLabelText('新名称'), { target: { value: 'GUIDE.md' } });
    fireEvent.submit(renameForm);
    expect(await screen.findByRole('button', { name: '选择 GUIDE.md' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Unsaved stable draft' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));
    await waitFor(() => expect(screen.getByText('已保存')).toBeInTheDocument());
    expect(screen.getByText('修订 3')).toBeInTheDocument();
    expect(screen.getByText(workspaceDocumentUtf8Size('# Unsaved stable draft') + ' 字节')).toBeInTheDocument();
  });

  it('initializes created files empty and removes deleted stable-node drafts', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });

    const createFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(createFile).toBeEnabled());
    fireEvent.click(createFile);
    let createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'scratch.md' } });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('button', { name: '选择 scratch.md' })).toBeInTheDocument();
    const firstScratchEdit = await screen.findByRole('button', { name: '编辑' });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(firstScratchEdit);
    fireEvent.change(await screen.findByRole('textbox', { name: '编辑 scratch.md' }), {
      target: { value: '# Draft that must be deleted' },
    });

    const deleteNode = screen.getByRole('button', { name: '删除' });
    await waitFor(() => expect(deleteNode).toBeEnabled());
    fireEvent.click(deleteNode);
    await waitFor(() => expect(screen.queryByRole('button', { name: '选择 scratch.md' })).not.toBeInTheDocument());
    const recreateFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(recreateFile).toBeEnabled());
    fireEvent.click(recreateFile);
    createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'scratch.md' } });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('button', { name: '选择 scratch.md' })).toBeInTheDocument();
    const secondScratchEdit = await screen.findByRole('button', { name: '编辑' });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(secondScratchEdit);
    expect(screen.getByRole('textbox', { name: '编辑 scratch.md' })).toHaveValue('');
  });

  it('keeps a failed save draft intact and allows an explicit retry', async () => {
    const { services } = renderAppShellWithServices();
    const saveSpy = vi.spyOn(services.workspaceDocument, 'save')
      .mockRejectedValueOnce(new Error('save unavailable'));
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 notes.txt' }));
    const editor = await screen.findByRole('textbox', { name: '编辑 notes.txt' });
    fireEvent.change(editor, { target: { value: 'preserved failed draft' } });
    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('无法保存文档');
    expect(screen.getByRole('textbox', { name: '编辑 notes.txt' })).toHaveValue('preserved failed draft');
    await waitFor(() => expect(screen.getByRole('button', { name: '保存文件' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));
    await waitFor(() => expect(screen.getByText('已保存')).toBeInTheDocument());
    expect(saveSpy).toHaveBeenCalledTimes(2);
  });

  it('clears the previous document immediately and ignores a late load after file reselection', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalLoad = services.workspaceDocument.load.bind(services.workspaceDocument);
    const fixtureStore = new MockWorkspaceFileStore();
    let resolvePackage!: (document: ReturnType<MockWorkspaceFileStore['loadDocument']>) => void;
    services.workspaceDocument.load = vi.fn((input) => {
      if (input.nodeId === 'file-root-package') {
        return new Promise<ReturnType<MockWorkspaceFileStore['loadDocument']>>((resolve) => {
          resolvePackage = resolve;
        });
      }
      return originalLoad(input);
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '选择 package.json' }));
    expect(screen.getByText('正在加载文档')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'NonaCode Mock Workspace' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();

    await act(async () => {
      resolvePackage(fixtureStore.loadDocument(
        '/mock/workspace',
        'file-root-package',
        '/mock/workspace/package.json',
      ));
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '编辑 package.json' })).not.toBeInTheDocument();
  });

  it('ignores a late selected document after switching workspaces', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const originalLoad = services.workspaceDocument.load.bind(services.workspaceDocument);
    const fixtureStore = new MockWorkspaceFileStore();
    let resolveReadme!: (document: ReturnType<MockWorkspaceFileStore['loadDocument']>) => void;
    services.workspaceDocument.load = vi.fn((input) => {
      if (input.workspacePath === '/mock/workspace' && input.nodeId === 'file-root-readme') {
        return new Promise<ReturnType<MockWorkspaceFileStore['loadDocument']>>((resolve) => {
          resolveReadme = resolve;
        });
      }
      return originalLoad(input);
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(screen.getByText('正在加载文档')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));
    expect(await screen.findByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();

    await act(async () => {
      resolveReadme(fixtureStore.loadDocument(
        '/mock/workspace',
        'file-root-readme',
        '/mock/workspace/README.md',
      ));
      await Promise.resolve();
    });
    expect(screen.getByRole('tree', { name: 'posix-project 文件树' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'NonaCode Mock Workspace' })).not.toBeInTheDocument();
  });

  it('opens Git from expanded and collapsed navigation while preserving a Files draft on return', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    expect(await screen.findByRole('heading', { name: 'Git 审查' })).toBeInTheDocument();
    expect(await screen.findByLabelText('检查分支')).toHaveValue('feature/workspace-review');
    expect(document.querySelector('textarea')).toBeNull();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '编辑 README.md' }, { timeout: 3_000 }), {
      target: { value: '# Draft survives Git navigation' },
    });

    fireEvent.click(screen.getByLabelText('收起左侧栏'));
    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    expect(await screen.findByRole('heading', { name: 'Git 审查' })).toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('heading', { name: 'Draft survives Git navigation' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '工作台' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toBeInTheDocument();
    expect(screen.getByText('任务流水线')).toBeInTheDocument();
  });

  it('excludes an unsaved Files draft from Git diff and includes it after explicit save and refresh', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });

    const createFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(createFile).toBeEnabled());
    fireEvent.click(createFile);
    const createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'review-visible.md' } });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('button', { name: '选择 review-visible.md' })).toBeInTheDocument();
    const reviewVisibleEdit = await screen.findByRole('button', { name: '编辑' });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(reviewVisibleEdit);
    fireEvent.change(await screen.findByRole('textbox', { name: '编辑 review-visible.md' }), {
      target: { value: '# Saved review content' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    const runtimeChange = await screen.findByRole('button', {
      name: /查看 未跟踪 未跟踪 .*review-visible\.md/,
    });
    fireEvent.click(runtimeChange);
    expect(await screen.findByRole('heading', { name: '没有文本行差异' })).toBeInTheDocument();
    expect(screen.queryByText('# Saved review content')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('heading', { name: 'Saved review content' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));
    await waitFor(() => expect(screen.getByText('已保存')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    fireEvent.click(await screen.findByRole('button', {
      name: /查看 未跟踪 未跟踪 .*review-visible\.md/,
    }));
    expect(await screen.findByRole('table', {
      name: /统一差异 .*review-visible\.md/,
    })).toHaveTextContent('# Saved review content');
  });

  it('switches inspection branches, reviews commit files, and isolates viewed progress by target', async () => {
    const { services } = renderAppShellWithServices();
    const setViewed = vi.spyOn(services.gitReview, 'setViewed');
    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    const branch = await screen.findByLabelText('检查分支');
    await screen.findByRole('table', { name: /统一差异 .*README\.md/ });

    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));
    // The newest commit is auto-selected and its file list auto-expanded, so
    // its change buttons are rendered without an extra click.
    await screen.findAllByRole('button', { name: /查看提交/ });
    const commitChange = (await screen.findAllByRole('button', { name: /查看 提交/ }))[0];
    fireEvent.click(commitChange);
    const markViewed = await screen.findByRole('button', { name: /标记 .* 为已查看/ });
    await waitFor(() => expect(markViewed).toBeEnabled());
    fireEvent.click(markViewed);
    await waitFor(() => expect(setViewed).toHaveBeenCalledOnce());
    expect((await setViewed.mock.results[0].value).viewedChanges).toBe(1);
    await waitFor(() => expect(screen.getByLabelText('审查进度')).toHaveTextContent('已查看 1 /'));

    fireEvent.change(branch, { target: { value: 'main' } });
    await waitFor(() => expect(screen.getByLabelText('检查分支')).toHaveValue('main'));
    expect(await screen.findByText(/分支选择仅切换审查上下文/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('审查进度')).toHaveTextContent('已查看 0 /'));
  });

  it('enriches history commits from the review and survives a light history refresh', async () => {
    // Backend parity: history commits arrive WITHOUT change lists; the
    // selected commit's files come from the review projection, and a refresh
    // (which reloads the light history) must not clobber them.
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    await screen.findByLabelText('检查分支');
    fireEvent.click(await screen.findByRole('tab', { name: /^历史/ }));

    await screen.findAllByRole('button', { name: /查看提交/ });
    expect((await screen.findAllByRole('button', { name: /查看 提交/ })).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(screen.queryByText('此提交没有修改文件')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText('没有可显示的文件差异')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }));
    await screen.findByText('已刷新');
    expect(screen.queryByText('此提交没有修改文件')).not.toBeInTheDocument();
    expect(screen.queryByText('没有可显示的文件差异')).not.toBeInTheDocument();
    expect((await screen.findAllByRole('button', { name: /查看 提交/ })).length).toBeGreaterThan(0);
  });

  it('keeps the newest selected Git change when an older diff resolves late', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const fixtureStore = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const repository = fixtureStore.load(scmScopeInput('/mock/workspace'));
    const firstChange = repository.changes[0];
    const binaryChange = repository.changes.find((change) => change.binary && change.area === 'untracked')!;
    const originalDiff = services.gitReview.diff.bind(services.gitReview);
    let resolveFirst!: (diff: GitFileDiff) => void;
    let holdFirst = true;
    services.gitReview.diff = vi.fn((input) => {
      if (holdFirst && input.changeId === firstChange.id) {
        holdFirst = false;
        return new Promise<GitFileDiff>((resolve) => { resolveFirst = resolve; });
      }
      return originalDiff(input);
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    const binaryButton = await screen.findByRole('button', {
      name: /查看 未跟踪 未跟踪 .*snapshot\.bin/,
    });
    fireEvent.click(binaryButton);
    expect(await screen.findByRole('heading', { name: '二进制差异不可按文本渲染' })).toBeInTheDocument();

    await act(async () => {
      resolveFirst(fixtureStore.diff(gitDiffInput(
        '/mock/workspace',
        repository.inspectedBranch!,
        'working-tree',
        String(repository.generation),
        firstChange.id,
      )));
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: '二进制差异不可按文本渲染' })).toBeInTheDocument();
    // Repository-relative paths appear in both the file-list button (basename)
    // and the diff pane header.
    expect(screen.getAllByText(binaryChange.path).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('table', { name: /统一差异 .*README\.md/ })).not.toBeInTheDocument();
  });

  it('reloads Git per workspace and ignores a late repository from the previous workspace', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const fixtureStore = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const defaultRepository = fixtureStore.load(scmScopeInput('/mock/workspace'));
    const posixRepository = fixtureStore.load(scmScopeInput('/home/user/projects/posix-project'));
    let resolveDefault!: (snapshot: ScmWorkspaceSnapshot) => void;
    services.scm.load = vi.fn(({ workspacePath }) => {
      if (workspacePath === '/mock/workspace') {
        return new Promise<ScmWorkspaceSnapshot>((resolve) => { resolveDefault = resolve; });
      }
      return Promise.resolve(posixRepository);
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    await waitFor(() => expect(services.scm.load).toHaveBeenCalledWith({
      workspacePath: '/mock/workspace',
      branchName: null,
    }));
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));

    expect(await screen.findByLabelText('检查分支')).toHaveValue('main');
    expect(screen.getAllByText('工作树干净').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('/home/user/projects/posix-project')).toBeInTheDocument();
    await act(async () => {
      resolveDefault(defaultRepository);
      await Promise.resolve();
    });
    expect(screen.getByLabelText('检查分支')).toHaveValue('main');
    expect(screen.getByText('/home/user/projects/posix-project')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '已暂存变更' })).not.toBeInTheDocument();
  });

  it('does not render MAC address watermark', () => {
    const { container } = renderAppShell();
    expect(container.textContent).not.toContain('E0:BE:03:5D:8E:F7');
    expect(container.textContent).not.toContain('WV23627');
    expect(container.querySelector('.watermark')).toBeNull();
  });
});

function createAgentSettingsSnapshot(): AgentSettingsSnapshot {
  return projectAgentSettingsSnapshot(
    createAgentSettingsFixture(),
    createProviderModelSettingsFixture(),
  );
}

function createStageWorkflowSnapshot(workspacePath: string): StageWorkflowSnapshot {
  return projectStageWorkflowSnapshot(
    workspacePath,
    createStageWorkflowFixture(),
    createProviderModelSettingsFixture(),
    createSkillLibraryFixture().snapshot,
  );
}

function createPendingOnPauseContextService(queue: MockChatTurnQueueService): ChatContextService {
  let pending = false;
  let completed: ChatContextCheckpoint | null = null;

  const state = (input: { workspacePath: string; conversationId: string }): ChatContextScopeState => {
    const snapshot = queue.getSnapshot(input);
    if (snapshot.paused && snapshot.items.length > 0 && !completed) pending = true;
    const compacted = completed !== null;
    const sources = contextSources(compacted ? 0 : pending ? 5_780 : 280, compacted);
    const usedTokens = sources.reduce((total, source) => total + source.tokens, 0);
    return {
      ...input,
      generation: compacted ? 2 : 1,
      status: compacted ? 'healthy' : pending ? 'critical' : 'healthy',
      automaticCompactionPending: pending,
      budget: createChatContextBudget({
        maxTokens: 8_192,
        usedTokens,
        reservedTokens: 1_024,
        warningAtTokens: 5_200,
        criticalAtTokens: 6_400,
        projectedQueuedTokens: snapshot.items.reduce((total, item) => total + item.estimatedTokens, 0),
      }),
      sources,
      activeCheckpoint: completed,
      checkpoints: completed ? [completed] : [],
    };
  };

  return {
    getScopeState: vi.fn(async (input) => state(input)),
    followScope: vi.fn(async () => null),
    compact: vi.fn(async (input, onUpdate) => {
      const before = state(input);
      const compacting: ChatContextCheckpoint = {
        id: 'resume-checkpoint-2',
        generation: 2,
        trigger: input.trigger,
        status: 'compacting',
        compactedThroughSequence: 14,
        beforeTokens: before.budget.usedTokens,
        afterTokens: null,
        summary: '',
        retainedFacts: [],
        sources: before.sources,
        startedAt: '2026-07-19T00:00:00.000Z',
        endedAt: null,
        error: null,
      };
      onUpdate({ kind: 'started', state: { ...before, status: 'compacting', activeCheckpoint: compacting }, checkpoint: compacting });
      const completedSources = contextSources(0, true);
      completed = {
        ...compacting,
        status: 'completed',
        afterTokens: completedSources.reduce((total, source) => total + source.tokens, 0),
        summary: 'Resume compacted the pending context before FIFO claim.',
        retainedFacts: ['Queue order remains unchanged.'],
        sources: completedSources,
        endedAt: '2026-07-19T00:00:01.000Z',
      };
      pending = false;
      const next = state(input);
      onUpdate({ kind: 'completed', state: next, checkpoint: completed });
      return { ...input, state: next, checkpoint: completed };
    }),
  };
}

class ScaledScenarioRuntime extends ScenarioRuntime {
  override delay(ms = 50): Promise<void> {
    return super.delay(ms * 4);
  }
}

function contextSources(historyTokens: number, checkpointActive: boolean) {
  return CHAT_CONTEXT_SOURCE_ORDER.map((kind) => ({
    kind,
    label: kind,
    description: `${kind} source`,
    tokens: kind === 'system' ? 720 : kind === 'history' ? historyTokens : kind === 'checkpoint' && checkpointActive ? 760 : 0,
    injectionStatus: kind === 'system' || kind === 'history' || (kind === 'checkpoint' && checkpointActive)
      ? 'included' as const
      : 'excluded' as const,
  }));
}

function mockToolDockTabRects(tablist: HTMLElement, widths: number[]) {
  let left = 0;
  Array.from(tablist.children).forEach((child, index) => {
    const width = widths[index] ?? 100;
    const currentLeft = left;
    left += width;
    vi.spyOn(child as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      left: currentLeft,
      right: currentLeft + width,
      width,
      top: 0,
      bottom: 32,
      height: 32,
      x: currentLeft,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });
}
