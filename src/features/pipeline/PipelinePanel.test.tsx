import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  pipelineLifecycleActionsForPhase,
  type PipelineCapabilities,
  type PipelineDetail,
  type PipelineLifecyclePhase,
  type PipelineLifecycleSnapshot,
} from '../../domain/pipeline';
import {
  createPipelineSummaryFixture,
  initialPipelineLifecycleFixtures,
  initialPipelineWorkspaceFixtures,
} from '../../mocks/fixtures/pipelineFixture';
import {
  PipelinePanel,
  type PipelinePanelActions,
  type PipelinePanelState,
} from './PipelinePanel';

const mockDetails = initialPipelineWorkspaceFixtures[0].details;
const mockPipelines = mockDetails.map(createPipelineSummaryFixture);
const reviewLifecycle = initialPipelineLifecycleFixtures.find(
  (fixture) => fixture.pipelineId === 'pipeline-mock-review',
)!.initial;
const reviewDetail = mockDetails.find(
  (item) => item.pipeline.pipelineId === 'pipeline-mock-review',
) as PipelineDetail;
const mockCapabilities: PipelineCapabilities = {
  source: 'mock-scenario',
  execution: 'simulated',
  detail: 'full',
  lifecycleMutations: 'simulated',
};

function renderPanel(overrides: Partial<PipelinePanelState & PipelinePanelActions> = {}) {
  const flat: PipelinePanelState & PipelinePanelActions = {
    capabilities: mockCapabilities,
    pipelines: mockPipelines,
    loading: false,
    selectedPipelineId: null,
    detailOpen: false,
    detail: null,
    detailLoading: false,
    detailError: null,
    lifecycle: null,
    lifecycleLoading: false,
    lifecycleError: null,
    lifecycleMutationPending: null,
    lifecycleMutationError: null,
    onSelectPipeline: vi.fn(),
    onCloseDetail: vi.fn(),
    onRetryDetail: vi.fn(),
    onRetryLifecycle: vi.fn(),
    onLifecycleAction: vi.fn(),
    onRetryLifecycleMutation: vi.fn(),
    onCreatePipeline: vi.fn(),
    creatingPipeline: false,
    creationDisabled: false,
    ...overrides,
  };
  const state: PipelinePanelState = {
    capabilities: flat.capabilities,
    pipelines: flat.pipelines,
    loading: flat.loading,
    selectedPipelineId: flat.selectedPipelineId,
    detailOpen: flat.detailOpen,
    detail: flat.detail,
    detailLoading: flat.detailLoading,
    detailError: flat.detailError,
    lifecycle: flat.lifecycle,
    lifecycleLoading: flat.lifecycleLoading,
    lifecycleError: flat.lifecycleError,
    lifecycleMutationPending: flat.lifecycleMutationPending,
    lifecycleMutationError: flat.lifecycleMutationError,
    creatingPipeline: flat.creatingPipeline,
    creationDisabled: flat.creationDisabled,
  };
  const actions: PipelinePanelActions = {
    onSelectPipeline: flat.onSelectPipeline,
    onCloseDetail: flat.onCloseDetail,
    onRetryDetail: flat.onRetryDetail,
    onRetryLifecycle: flat.onRetryLifecycle,
    onLifecycleAction: flat.onLifecycleAction,
    onRetryLifecycleMutation: flat.onRetryLifecycleMutation,
    onCreatePipeline: flat.onCreatePipeline,
  };
  return { props: flat, ...render(<PipelinePanel state={state} actions={actions} />) };
}

function lifecycleFor(
  phase: PipelineLifecyclePhase,
  overrides: Partial<PipelineLifecycleSnapshot> = {},
): PipelineLifecycleSnapshot {
  const activeStageId = phase === 'completed' || phase === 'applied' || phase === 'idle'
    ? null
    : phase === 'retrying'
      ? 'coding'
      : 'review';
  return {
    ...reviewLifecycle,
    phase,
    revision: 3,
    activeStageId,
    availableActions: pipelineLifecycleActionsForPhase(phase),
    rejectionReason: phase === 'rejected' || phase === 'retrying'
      ? '请补齐跨工作空间竞态证明。'
      : null,
    appliedAt: phase === 'applied' ? '2026-07-18T08:20:00.000Z' : null,
    ...overrides,
  };
}

describe('PipelinePanel', () => {
  it('renders accessible parallel Pipeline selection with typed status and Stage labels', () => {
    const { props } = renderPanel({ selectedPipelineId: 'pipeline-mock-coding' });

    expect(screen.getByRole('region', { name: '任务流水线列表' })).toBeInTheDocument();
    const review = screen.getByRole('button', { name: '查看任务流水线 完善 Pipeline Ledger 只读详情' });
    const coding = screen.getByRole('button', { name: '查看任务流水线 校验工作空间切换竞态' });
    expect(review).toHaveAttribute('aria-pressed', 'false');
    expect(coding).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('运行中').length).toBeGreaterThan(0);
    expect(screen.getByText('质量检查')).toBeInTheDocument();

    fireEvent.click(review);
    expect(props.onSelectPipeline).toHaveBeenCalledWith('pipeline-mock-review');
  });

  it('renders ordered Stage detail, nullable execution fields, retries, and long summaries', () => {
    const detail = mockDetails.find((item) => item.pipeline.pipelineId === 'pipeline-mock-coding') as PipelineDetail;
    renderPanel({
      selectedPipelineId: detail.pipeline.pipelineId,
      detailOpen: true,
      detail,
    });

    const region = screen.getByRole('region', { name: '任务流水线详情' });
    expect(within(region).getByText('Mock 场景')).toBeInTheDocument();
    const timeline = within(region).getByRole('list', { name: '阶段时间线' });
    expect(within(timeline).getAllByRole('listitem').map((item) => item.getAttribute('aria-label'))).toEqual([
      '需求整理 · 已完成',
      '方案设计 · 已打回',
      '编码实现 · 进行中',
    ]);
    expect(within(region).getByText('Ledger 未记录 Provider / Model')).toBeInTheDocument();
    expect(within(region).getByText('重试 1 次')).toBeInTheDocument();
    expect(within(region).getByText(/长摘要用于验证 420 px 侧栏/)).toHaveClass('break-words');
  });

  it('discloses a truncated Ledger page in the stage count and a visible notice', () => {
    const truncated: PipelineDetail = {
      ...reviewDetail,
      entries: reviewDetail.entries.slice(0, 2),
      hasMore: true,
    };
    renderPanel({
      selectedPipelineId: truncated.pipeline.pipelineId,
      detailOpen: true,
      detail: truncated,
    });

    const region = screen.getByRole('region', { name: '任务流水线详情' });
    // The count is a bounded page size, so it must not read as the pipeline total.
    expect(within(region).getByText('2+')).toBeInTheDocument();
    const notice = screen.getByTestId('pipeline-detail-truncated');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent('时间线已截断');
    expect(notice).toHaveTextContent('阶段记录数与时间线都只包含这部分记录');
  });

  it('keeps a complete Ledger page free of truncation copy', () => {
    renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
    });

    const region = screen.getByRole('region', { name: '任务流水线详情' });
    expect(screen.queryByTestId('pipeline-detail-truncated')).toBeNull();
    expect(within(region).getByText(String(reviewDetail.entries.length))).toBeInTheDocument();
    expect(within(region).queryByText(/\d+\+/)).toBeNull();
  });

  it('renders ledger-only capability copy and unavailable detail fields without fabrication', () => {
    const detail: PipelineDetail = {
      pipeline: {
        pipelineId: 'pipeline-ledger',
        cwd: 'D:/code/NonaCode',
        taskSummary: 'Ledger only task',
        pipelineStatus: 'running',
        stagesSnapshotJson: null,
        createdAt: '2026-07-18T00:00:00.000Z',
        finishedAt: null,
      },
      entries: [],
    };
    renderPanel({
      capabilities: {
        source: 'tauri-ledger',
        execution: 'unavailable',
        detail: 'ledger',
        lifecycleMutations: 'unavailable',
      },
      pipelines: [createPipelineSummaryFixture(detail)],
      selectedPipelineId: detail.pipeline.pipelineId,
      detailOpen: true,
      detail,
    });

    expect(screen.getByText('Tauri Ledger')).toBeInTheDocument();
    expect(screen.getByText(/不代表 Agent 或模型正在执行/)).toBeInTheDocument();
    expect(screen.getByText('生命周期控制不可用')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('仅提供只读 Ledger');
    expect(screen.getByText('Ledger 尚未记录 Stage 条目。')).toBeInTheDocument();
    expect(screen.queryByText(/Claude|Codex|Gemini/)).not.toBeInTheDocument();
  });

  it('renders review actions and owns accessible rejection validation, cancel, and submit state', () => {
    const { props } = renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
      lifecycle: lifecycleFor('reviewing'),
    });

    const lifecycleRegion = screen.getByRole('region', { name: 'Pipeline 生命周期' });
    expect(within(lifecycleRegion).getByText('Mock 生命周期控制')).toBeInTheDocument();
    expect(within(lifecycleRegion).getByText('等待审查')).toBeInTheDocument();

    fireEvent.click(within(lifecycleRegion).getByRole('button', { name: '通过审查并完成' }));
    expect(props.onLifecycleAction).toHaveBeenCalledWith('complete-stage', null);

    fireEvent.click(within(lifecycleRegion).getByRole('button', { name: '打回审查' }));
    const reason = within(lifecycleRegion).getByRole('textbox', { name: '打回原因' });
    expect(reason).toHaveAttribute('maxlength', '500');
    fireEvent.click(within(lifecycleRegion).getByRole('button', { name: '提交打回' }));
    expect(within(lifecycleRegion).getByRole('alert')).toHaveTextContent('请输入打回原因');

    fireEvent.change(reason, { target: { value: 'x'.repeat(501) } });
    fireEvent.click(within(lifecycleRegion).getByRole('button', { name: '提交打回' }));
    expect(within(lifecycleRegion).getByRole('alert')).toHaveTextContent('打回原因不能超过 500 个字符');

    fireEvent.change(reason, { target: { value: '  请补齐 Apply 隔离回归。  ' } });
    fireEvent.click(within(lifecycleRegion).getByRole('button', { name: '取消打回' }));
    expect(within(lifecycleRegion).queryByRole('textbox', { name: '打回原因' })).not.toBeInTheDocument();

    fireEvent.click(within(lifecycleRegion).getByRole('button', { name: '打回审查' }));
    fireEvent.change(within(lifecycleRegion).getByRole('textbox', { name: '打回原因' }), {
      target: { value: '  请补齐 Apply 隔离回归。  ' },
    });
    fireEvent.click(within(lifecycleRegion).getByRole('button', { name: '提交打回' }));
    expect(props.onLifecycleAction).toHaveBeenLastCalledWith('reject-review', '请补齐 Apply 隔离回归。');
  });

  it('renders rejected retry, pending locks, mutation failure retry, and bounded long reasons', () => {
    const longReason = '需要补充证据。'.repeat(40);
    const pending = renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
      lifecycle: lifecycleFor('rejected', { rejectionReason: longReason }),
      lifecycleMutationPending: 'retry-stage',
    });

    const pendingRegion = screen.getByRole('region', { name: 'Pipeline 生命周期' });
    expect(within(pendingRegion).getByRole('status', { name: '生命周期操作处理中' })).toHaveTextContent('正在重试返工阶段');
    expect(within(pendingRegion).getByRole('button', { name: '重试返工阶段' })).toBeDisabled();
    expect(within(pendingRegion).getByText(longReason)).toHaveClass('max-h-28', 'overflow-y-auto', 'break-words');
    pending.unmount();

    const failed = renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
      lifecycle: lifecycleFor('rejected'),
      lifecycleMutationError: 'Injected lifecycle failure',
    });
    const failedRegion = screen.getByRole('region', { name: 'Pipeline 生命周期' });
    expect(within(failedRegion).getByRole('alert')).toHaveTextContent('Injected lifecycle failure');
    fireEvent.click(within(failedRegion).getByRole('button', { name: '重试上次生命周期操作' }));
    expect(failed.props.onRetryLifecycleMutation).toHaveBeenCalledTimes(1);
    fireEvent.click(within(failedRegion).getByRole('button', { name: '重试返工阶段' }));
    expect(failed.props.onLifecycleAction).toHaveBeenCalledWith('retry-stage', null);
  });

  it('renders lifecycle loading/error retry, completed Apply, and the applied no-write receipt', () => {
    const loading = renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
      lifecycleLoading: true,
    });
    expect(screen.getByRole('status', { name: '正在加载 Pipeline 生命周期' })).toBeInTheDocument();
    loading.unmount();

    const failed = renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
      lifecycleError: 'Lifecycle read failed',
    });
    fireEvent.click(screen.getByRole('button', { name: '重试生命周期' }));
    expect(failed.props.onRetryLifecycle).toHaveBeenCalledTimes(1);
    failed.unmount();

    const completed = renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
      lifecycle: lifecycleFor('completed'),
    });
    fireEvent.click(screen.getByRole('button', { name: '记录 Mock Apply' }));
    expect(completed.props.onLifecycleAction).toHaveBeenCalledWith('apply-result', null);
    completed.unmount();

    renderPanel({
      selectedPipelineId: reviewDetail.pipeline.pipelineId,
      detailOpen: true,
      detail: reviewDetail,
      lifecycle: lifecycleFor('applied'),
    });
    expect(screen.getByRole('status', { name: 'Mock Apply 已记录' }))
      .toHaveTextContent('未写入工作空间、Git 或真实 worktree');
    expect(screen.queryByRole('button', { name: '记录 Mock Apply' })).not.toBeInTheDocument();
  });

  it('expands the detail inline below the selected card and pushes following cards down', () => {
    const firstId = mockPipelines[0].pipelineId;
    const firstDetail = mockDetails.find(
      (item) => item.pipeline.pipelineId === firstId,
    ) as PipelineDetail;
    renderPanel({
      selectedPipelineId: firstId,
      detailOpen: true,
      detail: firstDetail,
    });

    const detailRegion = screen.getByRole('region', { name: '任务流水线详情' });
    const firstCard = screen.getByRole('button', { name: `查看任务流水线 ${mockPipelines[0].taskSummary}` });
    const secondCard = screen.getByRole('button', { name: `查看任务流水线 ${mockPipelines[1].taskSummary}` });

    // 详情直接渲染在被点击卡片内部（内联扩展），而不是列表之外的独立面板
    expect(firstCard).toHaveAttribute('aria-expanded', 'true');
    expect(secondCard).toHaveAttribute('aria-expanded', 'false');
    expect(firstCard.compareDocumentPosition(detailRegion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(detailRegion.compareDocumentPosition(secondCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 其他任务卡片仍然在文档流中，随详情展开向下移动
    expect(secondCard).toBeVisible();
  });

  it('keeps detail loading, error retry, close, and empty actions independently accessible', () => {
    const loading = renderPanel({
      selectedPipelineId: mockPipelines[0].pipelineId,
      detailOpen: true,
      detailLoading: true,
    });
    expect(screen.getByRole('status', { name: '正在加载任务流水线详情' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭任务流水线详情' }));
    expect(loading.props.onCloseDetail).toHaveBeenCalledTimes(1);
    loading.unmount();

    const failed = renderPanel({
      selectedPipelineId: mockPipelines[0].pipelineId,
      detailOpen: true,
      detailError: 'detail failed',
    });
    expect(screen.getByRole('alert')).toHaveTextContent('detail failed');
    fireEvent.click(screen.getByRole('button', { name: '重试任务详情' }));
    expect(failed.props.onRetryDetail).toHaveBeenCalledTimes(1);
    failed.unmount();

    const empty = renderPanel({ pipelines: [] });
    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));
    expect(empty.props.onCreatePipeline).toHaveBeenCalledTimes(1);
  });
});
