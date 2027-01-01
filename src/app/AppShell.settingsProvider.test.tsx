import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import type { ProviderModelSettingsSnapshot } from '../domain/providerModelSettings';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import { AppError } from '../shared/types';
import { healthFixture } from '../mocks/fixtures/healthFixture';
import { installAppShellTestEnvironment, renderAppShell } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Settings: CLI harness, provider error redaction, and health', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('opens the Settings modal on Agents & CLI from the header while keeping the Composer mounted', async () => {
    renderAppShell();

    const settingsButton = screen.getByRole('button', { name: '设置' });
    fireEvent.click(settingsButton);

    const dialog = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(within(dialog).getByRole('heading', { name: '外部编程 CLI 引擎' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('region', { name: 'Provider 与 Model 设置' })).not.toBeInTheDocument();
    expect(settingsButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(dialog).getByRole('button', { name: '完成' }));
    expect(screen.queryByRole('dialog', { name: '系统设置弹窗' })).not.toBeInTheDocument();
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '设置' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('detects local CLI harnesses and enables Claude Code CLI in one click without requiring an API key', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    const dialog = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(await within(dialog).findByText('Claude Code')).toBeInTheDocument();
    expect(await within(dialog).findByText('Codex CLI')).toBeInTheDocument();

    const enableButtons = await within(dialog).findAllByRole('button', { name: '一键启用' });
    fireEvent.click(enableButtons[0]);

    expect(await within(dialog).findByText(/当前默认 CLI/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '完成' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Claude Code (CLI)' })).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('redacts a Provider settings load failure in the notification banner', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const privateFailure = 'settings load failed with private-provider-token';
    services.providerModelSettings.loadSettings = vi.fn().mockRejectedValueOnce(new AppError('VALIDATION_ERROR', privateFailure));
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByText('无法读取 Provider 设置')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(privateFailure);
    expect(screen.getByLabelText('关闭通知')).toBeInTheDocument();
  });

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

  it('drops late Provider settings success and failure after closing Settings modal', async () => {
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
    await screen.findByRole('dialog', { name: '系统设置弹窗' });
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    await act(async () => {
      resolveFirst(createProviderModelSettingsFixture());
      await first;
    });
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    await screen.findByRole('dialog', { name: '系统设置弹窗' });
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    await act(async () => {
      rejectSecond(new Error('late Provider settings failure'));
      await second.catch(() => undefined);
    });
    expect(screen.queryByText('late Provider settings failure')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });
});
