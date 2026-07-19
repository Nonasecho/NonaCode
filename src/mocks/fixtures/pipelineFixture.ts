import type {
  PipelineDetail,
  PipelineLedgerEntry,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../../domain/pipeline';
import {
  clonePipelineDetail,
  clonePipelineLifecycleSnapshot,
  pipelineLifecycleActionsForPhase,
} from '../../domain/pipeline';

export interface PipelineWorkspaceFixture {
  workspacePath: string;
  details: readonly PipelineDetail[];
}

export interface PipelineLifecycleFixture {
  workspacePath: string;
  pipelineId: string;
  stageSequence: readonly string[];
  applySummary: string;
  initial: PipelineLifecycleSnapshot;
}

const STANDARD_STAGE_SEQUENCE = ['intake', 'design', 'coding', 'review'] as const;
const MOCK_APPLY_SUMMARY = 'Mock Apply receipt 已记录；未写入工作空间、Git 或真实 worktree。';

const reviewPipeline: PipelineDetail = {
  pipeline: {
    pipelineId: 'pipeline-mock-review',
    cwd: '/mock/workspace',
    taskSummary: '完善 Pipeline Ledger 只读详情',
    pipelineStatus: 'running',
    stagesSnapshotJson: null,
    createdAt: '2026-07-18T08:00:00.000Z',
    finishedAt: null,
  },
  entries: [
    entry(1, 'pipeline-mock-review', 'intake', '2026-07-18T08:00:00.000Z', '2026-07-18T08:01:20.000Z', 'completed', {
      summary: '确认只读 Pipeline 列表、详情和阶段时间线的验收边界。',
    }),
    entry(2, 'pipeline-mock-review', 'design', '2026-07-18T08:01:20.000Z', '2026-07-18T08:04:00.000Z', 'completed', {
      providerId: 'openai',
      model: 'gpt-5',
      subagentRunId: 'run-design-1',
      summary: '定义 typed capability、独立详情 epoch 与 Mock/Tauri 可替换边界。',
    }),
    entry(3, 'pipeline-mock-review', 'coding', '2026-07-18T08:04:00.000Z', '2026-07-18T08:10:40.000Z', 'completed', {
      providerId: 'openai',
      model: 'gpt-5-codex',
      subagentRunId: 'run-coding-1',
      retryCount: 1,
      summary: '实现 workspace-scoped fixture store、detached snapshots 和选中详情恢复。',
    }),
    entry(4, 'pipeline-mock-review', 'review', '2026-07-18T08:10:40.000Z', null, 'running', {
      providerId: 'anthropic',
      model: 'claude-sonnet-4',
      subagentRunId: 'run-review-1',
      summary: '正在复核列表刷新、快速切换和工作空间切换时的迟到详情不会覆盖当前选择。',
    }),
  ],
};

const codingPipeline: PipelineDetail = {
  pipeline: {
    pipelineId: 'pipeline-mock-coding',
    cwd: '/mock/workspace',
    taskSummary: '校验工作空间切换竞态',
    pipelineStatus: 'running',
    stagesSnapshotJson: null,
    createdAt: '2026-07-18T08:03:00.000Z',
    finishedAt: null,
  },
  entries: [
    entry(11, 'pipeline-mock-coding', 'intake', '2026-07-18T08:03:00.000Z', '2026-07-18T08:04:10.000Z', 'completed', {
      summary: '枚举 active workspace、selected pipeline 与 request epoch 的一致性条件。',
    }),
    entry(12, 'pipeline-mock-coding', 'design', '2026-07-18T08:04:10.000Z', '2026-07-18T08:06:30.000Z', 'rejected', {
      providerId: 'google',
      model: 'gemini-2.5-pro',
      subagentRunId: 'run-design-2',
      summary: '首次方案把列表刷新和详情请求共用一个 epoch，可能导致互相误判为迟到结果。',
    }),
    entry(13, 'pipeline-mock-coding', 'coding', '2026-07-18T08:06:30.000Z', null, 'running', {
      providerId: 'openai',
      model: 'gpt-5-codex',
      subagentRunId: 'run-coding-2',
      retryCount: 1,
      summary: '将列表与详情请求拆成独立 epoch，并保持工作空间 epoch 作为 create 的一致性边界；长摘要用于验证 420 px 侧栏在窄视口下换行，不制造根级横向滚动。',
    }),
  ],
};

const dispatchedPipeline: PipelineDetail = {
  pipeline: {
    pipelineId: 'pipeline-mock-dispatched',
    cwd: '/mock/workspace',
    taskSummary: '准备桌面视觉验收',
    pipelineStatus: 'dispatched',
    stagesSnapshotJson: null,
    createdAt: '2026-07-18T08:12:00.000Z',
    finishedAt: null,
  },
  entries: [
    entry(21, 'pipeline-mock-dispatched', 'intake', '2026-07-18T08:12:00.000Z', null, 'running', {
      summary: null,
    }),
  ],
};

const posixPipeline: PipelineDetail = {
  pipeline: {
    pipelineId: 'pipeline-posix-intake',
    cwd: '/home/user/projects/posix-project',
    taskSummary: '复核 POSIX 工作空间 Pipeline',
    pipelineStatus: 'created',
    stagesSnapshotJson: null,
    createdAt: '2026-07-18T09:00:00.000Z',
    finishedAt: null,
  },
  entries: [],
};

export const initialPipelineWorkspaceFixtures: readonly PipelineWorkspaceFixture[] = [
  {
    workspacePath: '/mock/workspace',
    details: [reviewPipeline, codingPipeline, dispatchedPipeline],
  },
  {
    workspacePath: '/home/user/projects/posix-project',
    details: [posixPipeline],
  },
  {
    workspacePath: 'D:\\code\\WindowsProject',
    details: [],
  },
];

export const initialPipelineLifecycleFixtures: readonly PipelineLifecycleFixture[] = [
  lifecycleFixture('/mock/workspace', reviewPipeline.pipeline.pipelineId, 'reviewing', 'review'),
  lifecycleFixture(
    '/mock/workspace',
    codingPipeline.pipeline.pipelineId,
    'retrying',
    'coding',
    codingPipeline.entries.find((entry) => entry.outcome === 'rejected')?.summary ?? '审查要求返工。',
  ),
  lifecycleFixture('/mock/workspace', dispatchedPipeline.pipeline.pipelineId, 'executing', 'intake'),
  lifecycleFixture('/home/user/projects/posix-project', posixPipeline.pipeline.pipelineId, 'idle', null),
];

export function createPipelineSummaryFixture(detail: PipelineDetail): PipelineSummary {
  const lastEntry = detail.entries.at(-1) ?? null;
  return {
    pipelineId: detail.pipeline.pipelineId,
    cwd: detail.pipeline.cwd,
    taskSummary: detail.pipeline.taskSummary,
    pipelineStatus: detail.pipeline.pipelineStatus,
    createdAt: detail.pipeline.createdAt,
    lastStageId: lastEntry?.stageId ?? null,
    entryCount: detail.entries.length,
  };
}

export function createNewPipelineDetailFixture(
  pipelineId: string,
  cwd: string,
  taskSummary: string,
  createdAt: string,
): PipelineDetail {
  return {
    pipeline: {
      pipelineId,
      cwd,
      taskSummary,
      pipelineStatus: 'running',
      stagesSnapshotJson: null,
      createdAt,
      finishedAt: null,
    },
    entries: [entry(1, pipelineId, 'intake', createdAt, null, 'running')],
  };
}

export function createNewPipelineLifecycleFixture(
  workspacePath: string,
  pipelineId: string,
): PipelineLifecycleFixture {
  return lifecycleFixture(workspacePath, pipelineId, 'executing', 'intake');
}

export function clonePipelineWorkspaceFixture(fixture: PipelineWorkspaceFixture): PipelineWorkspaceFixture {
  return {
    workspacePath: fixture.workspacePath,
    details: fixture.details.map(clonePipelineDetail),
  };
}

export function clonePipelineLifecycleFixture(fixture: PipelineLifecycleFixture): PipelineLifecycleFixture {
  return {
    workspacePath: fixture.workspacePath,
    pipelineId: fixture.pipelineId,
    stageSequence: [...fixture.stageSequence],
    applySummary: fixture.applySummary,
    initial: clonePipelineLifecycleSnapshot(fixture.initial),
  };
}

export function createRunningPipelineLifecycleEntryFixture(
  id: number,
  pipelineId: string,
  stageId: string,
  subagentRunId: string,
  providerId: string | null,
  model: string | null,
  startedAt: string,
  summary: string | null,
  retryCount: number,
): PipelineLedgerEntry {
  return entry(id, pipelineId, stageId, startedAt, null, 'running', {
    subagentRunId,
    providerId,
    model,
    summary,
    retryCount,
  });
}

export function createPipelineApplyReceiptEntryFixture(
  id: number,
  pipelineId: string,
  timestamp: string,
  summary: string,
): PipelineLedgerEntry {
  return entry(id, pipelineId, 'apply', timestamp, timestamp, 'completed', { summary });
}

function lifecycleFixture(
  workspacePath: string,
  pipelineId: string,
  phase: PipelineLifecycleSnapshot['phase'],
  activeStageId: string | null,
  rejectionReason: string | null = null,
): PipelineLifecycleFixture {
  return {
    workspacePath,
    pipelineId,
    stageSequence: [...STANDARD_STAGE_SEQUENCE],
    applySummary: MOCK_APPLY_SUMMARY,
    initial: {
      workspacePath,
      pipelineId,
      phase,
      revision: 1,
      activeStageId,
      availableActions: pipelineLifecycleActionsForPhase(phase),
      rejectionReason,
      appliedAt: null,
    },
  };
}

function entry(
  id: number,
  pipelineId: string,
  stageId: string,
  startedAt: string,
  endedAt: string | null,
  outcome: PipelineLedgerEntry['outcome'],
  overrides: Partial<PipelineLedgerEntry> = {},
): PipelineLedgerEntry {
  return {
    id,
    pipelineId,
    stageId,
    subagentRunId: null,
    providerId: null,
    model: null,
    startedAt,
    endedAt,
    outcome,
    summary: null,
    retryCount: 0,
    ...overrides,
  };
}
