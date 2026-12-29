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

describe('AppShell · Settings: provider, health and import', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('opens the Settings modal on Agents & CLI from the header while keeping the Composer mounted', async () => {
    renderAppShell();

    const settingsButton = screen.getByRole('button', { name: '设置' });
    fireEvent.click(settingsButton);

    const dialog = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(within(dialog).getByRole('heading', { name: '外部编程 CLI 引擎' })).toBeInTheDocument();
    expect(await within(dialog).findByRole('region', { name: 'Provider 与 Model 设置' })).toBeInTheDocument();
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

    expect(await screen.findByRole('button', { name: /选择模型，当前 Claude Code \(CLI\)/ })).toBeEnabled();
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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);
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
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, health: replacementHealth }} />);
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

    render(<AppShell initialRightDrawerOpen services={services} />);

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

    render(<AppShell initialRightDrawerOpen services={services} chatRuntimeAvailable={false} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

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
    render(<AppShell initialRightDrawerOpen services={services} />);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByText('正在读取 Provider 设置')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    await act(async () => {
      resolveFirst(createProviderModelSettingsFixture());
      await first;
    });
    expect(screen.queryByRole('region', { name: 'Provider 与 Model 设置' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByText('正在读取 Provider 设置')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    await act(async () => {
      rejectSecond(new Error('late Provider settings failure'));
      await second.catch(() => undefined);
    });
    expect(screen.queryByText('late Provider settings failure')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });
});
