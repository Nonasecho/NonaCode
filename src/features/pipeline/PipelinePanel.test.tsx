import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PipelineCapabilities, PipelineDetail } from '../../domain/pipeline';
import {
  createPipelineSummaryFixture,
  initialPipelineWorkspaceFixtures,
} from '../../mocks/fixtures/pipelineFixture';
import { PipelinePanel } from './PipelinePanel';

const mockDetails = initialPipelineWorkspaceFixtures[0].details;
const mockPipelines = mockDetails.map(createPipelineSummaryFixture);
const mockCapabilities: PipelineCapabilities = {
  source: 'mock-scenario',
  execution: 'simulated',
  detail: 'full',
  lifecycleMutations: 'deferred',
};

function renderPanel(overrides: Partial<React.ComponentProps<typeof PipelinePanel>> = {}) {
  const props: React.ComponentProps<typeof PipelinePanel> = {
    capabilities: mockCapabilities,
    pipelines: mockPipelines,
    loading: false,
    selectedPipelineId: null,
    detailOpen: false,
    detail: null,
    detailLoading: false,
    detailError: null,
    onSelectPipeline: vi.fn(),
    onCloseDetail: vi.fn(),
    onRetryDetail: vi.fn(),
    onCreatePipeline: vi.fn(),
    creatingPipeline: false,
    creationDisabled: false,
    ...overrides,
  };
  return { props, ...render(<PipelinePanel {...props} />) };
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
        lifecycleMutations: 'deferred',
      },
      pipelines: [createPipelineSummaryFixture(detail)],
      selectedPipelineId: detail.pipeline.pipelineId,
      detailOpen: true,
      detail,
    });

    expect(screen.getByText('Tauri Ledger')).toBeInTheDocument();
    expect(screen.getByText(/不代表 Agent 或模型正在执行/)).toBeInTheDocument();
    expect(screen.getByText('Ledger 尚未记录 Stage 条目。')).toBeInTheDocument();
    expect(screen.queryByText(/Claude|Codex|Gemini/)).not.toBeInTheDocument();
  });

  it('keeps detail loading, error retry, close, and empty actions independently accessible', () => {
    const loading = renderPanel({ detailOpen: true, detailLoading: true });
    expect(screen.getByRole('status', { name: '正在加载任务流水线详情' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭任务流水线详情' }));
    expect(loading.props.onCloseDetail).toHaveBeenCalledTimes(1);
    loading.unmount();

    const failed = renderPanel({ detailOpen: true, detailError: 'detail failed' });
    expect(screen.getByRole('alert')).toHaveTextContent('detail failed');
    fireEvent.click(screen.getByRole('button', { name: '重试任务详情' }));
    expect(failed.props.onRetryDetail).toHaveBeenCalledTimes(1);
    failed.unmount();

    const empty = renderPanel({ pipelines: [] });
    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));
    expect(empty.props.onCreatePipeline).toHaveBeenCalledTimes(1);
  });
});
