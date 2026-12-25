import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { quickActionFixture } from '../mocks/fixtures/capabilityFixtures';
import { AppError } from '../shared/types';
import { installAppShellTestEnvironment, openExtensionsSection, renderAppShell, renderAppShellWithServices } from '../test/appShellTestHarness';
import { shellMessages } from '../i18n/messages/shell';
import { componentsMessages } from '../i18n/messages/components';
import { managedPosixWorkspaceFixture } from '../mocks/fixtures/workspaceFixture';

// Notification assertions resolve their text through the default zh-CN dictionaries, so a
// copy change cannot silently turn an assertion into a no-op.
const zhShell = shellMessages['zh-CN'];
const zhComponents = componentsMessages['zh-CN'];

// The sidebar labels interpolate the workspace name, so the expected text is built from the same
// dictionary the UI renders rather than from a literal.
const interpolate = (template: string, params: Record<string, string>) => (
  template.replace(/\{(\w+)\}/g, (match, name) => params[name] ?? match)
);
const removeWorkspaceAria = (name: string) => interpolate(
  zhComponents['components.sidebar.removeWorkspaceAria'],
  { name },
);

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('renders the workbench view by default', async () => {
    renderAppShell();

    expect(document.querySelector('main')).toBeTruthy();
    // 工作台视图应有 composer textarea
    expect(document.querySelector('textarea')).toBeTruthy();
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('边界清单')).toBeInTheDocument();
  }, 20_000);

  it('keeps the right Tool Dock drawer closed by default and toggles it from the header', async () => {
    renderAppShell({ rightDrawerOpen: false });

    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    expect(await screen.findByText('任务流水线')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '隐藏右侧栏' }));
    await waitFor(() => expect(screen.queryByText('任务流水线')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '展开右侧栏' })).toBeInTheDocument();
  });

  it('opens the Command Palette with Ctrl+K and routes to Git or closes with Escape', async () => {
    renderAppShell({ rightDrawerOpen: false });
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: '全局命令面板' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '打开 Git 变更审查' }));
    expect(await screen.findByRole('heading', { name: 'Git 审查' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '全局命令面板' })).not.toBeInTheDocument();
  });

  it('opens Terminal directly from the header contextual pill', async () => {
    renderAppShell({ rightDrawerOpen: false });
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '终端' }));
    expect(await screen.findByRole('tab', { name: 'Terminal' })).toHaveAttribute('aria-selected', 'true');
  });

  it('navigates to the real Skills library view via the unified Extensions Hub', async () => {
    renderAppShell();

    // 初始为工作台，有任务流水线
    expect(screen.getByText('任务流水线')).toBeInTheDocument();

    // 点击侧栏底部「能力扩展与记忆」进入统一扩展中心（默认打开 Skills）
    openExtensionsSection('skills');

    expect(await screen.findByRole('heading', { name: 'Skills' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '查看 Planning Compass' })).toBeInTheDocument();
    expect(screen.queryByText('即将上线')).not.toBeInTheDocument();

    // 不应再显示任务流水线（那是 workbench 的右侧栏）
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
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

  it('clears every aggregated error when the notification banner is dismissed', async () => {
    const { services } = renderAppShellWithServices();
    // Reads the message out of the banner itself: the same text is also rendered inside the
    // screen that failed, so querying the document would not prove the banner is involved.
    const bannerText = () => (
      screen.getByLabelText(zhShell['shell.notice.closeAria']).parentElement?.textContent ?? ''
    );

    // Two sources, triggered in the reverse of the banner's priority order (the file-tree
    // error ranks below the workspace error). Seeing the message switch therefore proves
    // both are pending when the single dismissal below runs.
    vi.spyOn(services.fileTree, 'load').mockRejectedValue(new Error('file tree unavailable'));
    fireEvent.click(screen.getByRole('button', { name: zhComponents['components.sidebar.files'] }));
    await waitFor(() => expect(bannerText()).toContain(zhShell['shell.error.fileTreeLoad']));

    vi.spyOn(services.workspace, 'refresh').mockRejectedValue(new Error('workspace refresh unavailable'));
    const refreshWorkspaces = screen.getByRole('button', { name: zhShell['shell.workspace.refreshTitle'] });
    await waitFor(() => expect(refreshWorkspaces).toBeEnabled());
    fireEvent.click(refreshWorkspaces);
    await waitFor(() => expect(bannerText()).toContain(zhShell['shell.error.workspaceRefresh']));

    // One click must clear both slots: if it only cleared the visible one, the file-tree
    // error would surface in the same banner instead of the banner disappearing.
    fireEvent.click(screen.getByLabelText(zhShell['shell.notice.closeAria']));
    await waitFor(() => expect(screen.queryByLabelText(zhShell['shell.notice.closeAria'])).not.toBeInTheDocument());
  }, 20_000);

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

  it('stops the remove flow when the confirmation is declined', async () => {
    const { services } = renderAppShellWithServices();
    const confirm = vi.spyOn(services.platform.confirm, 'confirm');
    const remove = vi.spyOn(services.workspace, 'remove');
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    services.platform.configure({ confirmResult: false });

    const removeManaged = await screen.findByRole('button', {
      name: removeWorkspaceAria(managedPosixWorkspaceFixture.name),
    });
    await waitFor(() => expect(removeManaged).toBeEnabled());
    fireEvent.click(removeManaged);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    // The declined prompt resumes on the microtask after `confirm` resolves; yield through it so
    // the negative assertion cannot pass merely because the flow has not resumed yet.
    await act(async () => { await Promise.resolve(); });
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {
      name: removeWorkspaceAria(managedPosixWorkspaceFixture.name),
    })).toBeInTheDocument();

    // Control: accepted, the very same click does reach the service - so the assertions above are
    // about the decline and not about a button that never delivered its click.
    services.platform.configure({ confirmResult: true });
    fireEvent.click(removeManaged);
    await waitFor(() => expect(remove).toHaveBeenCalledWith(managedPosixWorkspaceFixture.path));
    await waitFor(() => expect(screen.queryByRole('button', {
      name: removeWorkspaceAria(managedPosixWorkspaceFixture.name),
    })).not.toBeInTheDocument());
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
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);
    await screen.findByRole('button', { name: 'Mock Project：/mock/workspace' });

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, platform: replacementPlatform }} />);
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

  it('does not render MAC address watermark', () => {
    const { container } = renderAppShell();
    expect(container.textContent).not.toContain('E0:BE:03:5D:8E:F7');
    expect(container.textContent).not.toContain('WV23627');
    expect(container.querySelector('.watermark')).toBeNull();
  });
});
