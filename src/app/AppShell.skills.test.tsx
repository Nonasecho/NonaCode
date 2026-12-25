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

describe('AppShell · Skills', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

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
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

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

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, skillLibrary: replacement.skillLibrary }} />);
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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    const { rerender } = render(<AppShell initialRightDrawerOpen services={services} />);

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

    rerender(<AppShell initialRightDrawerOpen services={{ ...services, clawHub: replacement.clawHub }} />);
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
});
