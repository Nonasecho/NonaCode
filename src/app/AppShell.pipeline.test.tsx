import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { clonePipelineDetail, clonePipelineLifecycleSnapshot } from '../domain/pipeline';
import { createPipelineSummaryFixture, initialPipelineLifecycleFixtures, initialPipelineWorkspaceFixtures } from '../mocks/fixtures/pipelineFixture';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { installAppShellTestEnvironment, renderAppShell, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Pipeline', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
    render(<AppShell initialRightDrawerOpen services={services} />);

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
});
