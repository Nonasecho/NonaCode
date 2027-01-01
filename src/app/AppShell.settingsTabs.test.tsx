import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { installAppShellTestEnvironment } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Simplified Settings modal tabs (CLI, General, Memory)', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('lazy-loads the 3 simplified Settings tabs, omits retired tabs, remembers the active section, and preserves the Chat draft', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const loadProviders = vi.spyOn(services.providerModelSettings, 'loadSettings');
    const loadAgents = vi.spyOn(services.agentCatalog, 'loadCatalog');
    const loadStages = vi.spyOn(services.stageWorkflow, 'loadWorkflow');
    const loadPolicy = vi.spyOn(services.executionPolicy, 'loadPolicy');
    const loadCron = vi.spyOn(services.cronTasks, 'load');
    const loadMemory = vi.spyOn(services.memoryBrowser, 'browse');
    const loadMcpHub = vi.spyOn(services.mcpHub, 'browse');
    const loadSystemTools = vi.spyOn(services.systemToolSettings, 'load');
    const loadHooks = vi.spyOn(services.hooks, 'load');
    const loadAppSettings = vi.spyOn(services.appSettings, 'loadSettings');
    const mutateAppSettings = vi.spyOn(services.appSettings, 'mutateSettings');
    render(<AppShell services={services} />);

    const draft = 'draft survives simplified Settings modal navigation';
    const composer = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(composer).toBeEnabled());
    fireEvent.change(composer, { target: { value: draft } });
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    const dialog = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(await within(dialog).findByRole('heading', { name: '外部编程 CLI 引擎' })).toBeInTheDocument();
    expect(loadProviders).toHaveBeenCalledTimes(1);
    expect(loadAgents).not.toHaveBeenCalled();
    expect(loadStages).not.toHaveBeenCalled();
    expect(loadPolicy).not.toHaveBeenCalled();
    expect(loadCron).not.toHaveBeenCalled();
    expect(loadMemory).not.toHaveBeenCalled();
    expect(loadMcpHub).not.toHaveBeenCalled();
    expect(loadSystemTools).not.toHaveBeenCalled();
    expect(loadHooks).not.toHaveBeenCalled();
    expect(loadAppSettings).not.toHaveBeenCalled();

    expect(within(dialog).getAllByRole('tab')).toHaveLength(3);
    expect(within(dialog).getByRole('tab', { name: '智能体与 CLI' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).queryByRole('tab', { name: 'Cron 任务' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'Stage 与工作流' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: '执行与协作' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'MCP 服务' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: '工具与权限' })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('tab', { name: '项目记忆' }));
    expect(await within(dialog).findByTestId('memory-browser-view')).toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'Organizer' })).not.toBeInTheDocument();
    await waitFor(() => expect(loadMemory).toHaveBeenCalledTimes(1));

    fireEvent.click(within(dialog).getByRole('tab', { name: '通用与外观' }));
    expect(await within(dialog).findByText('常用快捷键')).toBeInTheDocument();
    await waitFor(() => expect(loadAppSettings).toHaveBeenCalledTimes(1));
    const darkRadio = await within(dialog).findByRole('radio', { name: '深色' });
    await waitFor(() => expect(darkRadio).toBeEnabled());
    fireEvent.click(darkRadio);
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-app-theme', 'dark'));
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(mutateAppSettings).toHaveBeenCalledWith({
      action: 'set-theme',
      theme: 'dark',
      expectedRevision: 1,
    });

    fireEvent.change(within(dialog).getByLabelText('语言'), {
      target: { value: 'en-US' },
    });
    await waitFor(() => expect(document.documentElement.lang).toBe('en-US'));
    expect(mutateAppSettings).toHaveBeenCalledWith({
      action: 'set-language',
      language: 'en-US',
      expectedRevision: 2,
    });
    fireEvent.change(within(dialog).getByLabelText('语言'), {
      target: { value: 'zh-CN' },
    });
    await waitFor(() => expect(document.documentElement.lang).toBe('zh-CN'));

    fireEvent.click(within(dialog).getByRole('button', { name: '完成' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toHaveValue(draft);

    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    const reopened = await screen.findByRole('dialog', { name: '系统设置弹窗' });
    expect(within(reopened).getByRole('tab', { name: '通用与外观' })).toHaveAttribute('aria-selected', 'true');
    expect(loadAgents).not.toHaveBeenCalled();
    expect(loadStages).not.toHaveBeenCalled();
    expect(loadPolicy).not.toHaveBeenCalled();
    expect(loadCron).not.toHaveBeenCalled();
    expect(loadMcpHub).not.toHaveBeenCalled();
    expect(loadSystemTools).not.toHaveBeenCalled();
    expect(loadHooks).not.toHaveBeenCalled();
  });
});
