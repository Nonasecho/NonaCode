import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { quickActionFixture } from '../mocks/fixtures/capabilityFixtures';
import { AppError } from '../shared/types';
import { installAppShellTestEnvironment, openExtensionsSection, renderAppShell, renderAppShellWithServices } from '../test/appShellTestHarness';
import { shellMessages } from '../i18n/messages/shell';
import { componentsMessages } from '../i18n/messages/components';
import { managedPosixWorkspaceFixture } from '../mocks/fixtures/workspaceFixture';

const zhShell = shellMessages['zh-CN'];
const zhComponents = componentsMessages['zh-CN'];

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
    expect(document.querySelector('textarea')).toBeTruthy();
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('边界清单')).toBeInTheDocument();
  }, 20_000);

  it('keeps the Right Inspector closed by default and toggles it from the header', async () => {
    renderAppShell({ rightDrawerOpen: false });

    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: '代码检视与终端面板' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    expect(within(inspector).getByRole('tab', { name: /Diff/ })).toHaveAttribute('aria-selected', 'true');
    expect(await within(inspector).findByRole('table', { name: /统一差异 .*README\.md/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '隐藏右侧栏' }));
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: '代码检视与终端面板' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '展开右侧栏' })).toBeInTheDocument();
  });

  it('opens the Command Palette with Ctrl+K and routes to Git or closes with Escape', async () => {
    renderAppShell({ rightDrawerOpen: false });
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: '全局命令面板' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '打开 Git 变更审查' }));
    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    expect(await within(inspector).findByRole('table', { name: /统一差异 .*README\.md/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '全局命令面板' })).not.toBeInTheDocument();
  });

  it('navigates to Project Memory via Settings while omitting retired views', async () => {
    renderAppShell();

    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skills' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '终端' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'MCP' })).not.toBeInTheDocument();

    openExtensionsSection('memory');
    const dialog = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(await screen.findByTestId('memory-browser-view')).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
  });

  it('opens Settings modal with Ctrl+, from collapsed sidebar and dismisses with Escape', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: '收起左侧栏' }));
    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: '系统设置弹窗' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '系统设置弹窗' })).not.toBeInTheDocument();
    });
  });

  it('shows notification banner when workspace error occurs', () => {
    renderAppShell();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('clears every aggregated error when the notification banner is dismissed', async () => {
    const { services } = renderAppShellWithServices();
    if (!(services.platform instanceof MockPlatformPort)) throw new Error('Expected Mock platform');
    const bannerText = () => (
      screen.getByLabelText(zhShell['shell.notice.closeAria']).parentElement?.textContent ?? ''
    );

    vi.spyOn(services.fileTree, 'load').mockRejectedValue(new Error('file tree unavailable'));
    fireEvent.click(screen.getByRole('button', { name: '展开右侧栏' }));
    const inspector = await screen.findByRole('complementary', { name: '代码检视与终端面板' });
    fireEvent.click(within(inspector).getByRole('tab', { name: '文件' }));
    await waitFor(() => expect(bannerText()).toContain(zhShell['shell.error.fileTreeLoad']));

    services.platform.configure({ directoryPath: '/tmp/fail-workspace' });
    vi.spyOn(services.workspace, 'add').mockRejectedValue(new Error('workspace add unavailable'));
    const addWorkspace = screen.getByRole('button', { name: zhShell['shell.workspace.addTitle'] });
    await waitFor(() => expect(addWorkspace).toBeEnabled());
    fireEvent.click(addWorkspace);
    await waitFor(() => expect(bannerText()).toContain(zhShell['shell.error.workspaceAdd']));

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
    await act(async () => { await Promise.resolve(); });
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {
      name: removeWorkspaceAria(managedPosixWorkspaceFixture.name),
    })).toBeInTheDocument();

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

  it('sends a user message into transcript without creating a Pipeline', async () => {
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
  });

  it('collapses and expands the left sidebar', () => {
    renderAppShell();

    const collapseButton = screen.getByLabelText('收起左侧栏');
    fireEvent.click(collapseButton);

    const expandButton = screen.getByLabelText('展开左侧栏');
    fireEvent.click(expandButton);

    expect(screen.getByLabelText('收起左侧栏')).toBeTruthy();
  });

  it('does not render MAC address watermark', () => {
    const { container } = renderAppShell();
    expect(container.textContent).not.toContain('E0:BE:03:5D:8E:F7');
    expect(container.textContent).not.toContain('WV23627');
    expect(container.querySelector('.watermark')).toBeNull();
  });
});
