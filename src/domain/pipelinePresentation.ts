import type {
  PipelineCapabilities,
  PipelineSource,
  PipelineStageOutcome,
  PipelineStatus,
} from './pipeline';

export type PipelineTone = 'slate' | 'sky' | 'emerald' | 'amber' | 'rose';

export interface PipelinePresentation {
  label: string;
  tone: PipelineTone;
}

const PIPELINE_STATUS_CATALOG: Readonly<Record<PipelineStatus, PipelinePresentation>> = {
  created: { label: '已创建', tone: 'slate' },
  dispatched: { label: '已派发', tone: 'sky' },
  running: { label: '运行中', tone: 'emerald' },
  completed: { label: '已完成', tone: 'emerald' },
  failed: { label: '失败', tone: 'rose' },
  cancelled: { label: '已取消', tone: 'slate' },
};

const PIPELINE_STAGE_CATALOG: Readonly<Record<string, PipelinePresentation>> = {
  intake: { label: '需求整理', tone: 'sky' },
  design: { label: '方案设计', tone: 'amber' },
  coding: { label: '编码实现', tone: 'emerald' },
  review: { label: '质量检查', tone: 'rose' },
};

const PIPELINE_OUTCOME_CATALOG: Readonly<Record<PipelineStageOutcome, PipelinePresentation>> = {
  running: { label: '进行中', tone: 'sky' },
  completed: { label: '已完成', tone: 'emerald' },
  failed: { label: '失败', tone: 'rose' },
  rejected: { label: '已打回', tone: 'amber' },
};

const PIPELINE_SOURCE_CATALOG: Readonly<Record<PipelineSource, { label: string; description: string }>> = {
  'mock-scenario': {
    label: 'Mock 场景',
    description: '确定性模拟数据，用于验证列表、详情和阶段时间线。',
  },
  'tauri-ledger': {
    label: 'Tauri Ledger',
    description: '仅展示已记录的 Ledger 状态，不代表 Agent 或模型正在执行。',
  },
};

export function pipelineStatusPresentation(status: PipelineStatus): PipelinePresentation {
  return PIPELINE_STATUS_CATALOG[status];
}

export function pipelineStagePresentation(stageId: string | null): PipelinePresentation {
  if (!stageId) {
    return { label: '等待阶段', tone: 'slate' };
  }
  return PIPELINE_STAGE_CATALOG[stageId] ?? { label: stageId, tone: 'slate' };
}

export function pipelineOutcomePresentation(outcome: PipelineStageOutcome): PipelinePresentation {
  return PIPELINE_OUTCOME_CATALOG[outcome];
}

export function pipelineSourcePresentation(capabilities: PipelineCapabilities): {
  label: string;
  description: string;
} {
  return PIPELINE_SOURCE_CATALOG[capabilities.source];
}

export function formatPipelineTimestamp(value: string | null): string {
  if (!value) return '未记录';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '未记录';
  return date.toLocaleString([], {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatPipelineDuration(startedAt: string, endedAt: string | null): string {
  if (!endedAt) return '进行中';
  const started = new Date(startedAt).getTime();
  const ended = new Date(endedAt).getTime();
  if (!Number.isFinite(started) || !Number.isFinite(ended) || ended < started) return '未记录';
  const seconds = Math.round((ended - started) / 1_000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return remainingSeconds > 0 ? `${minutes} 分 ${remainingSeconds} 秒` : `${minutes} 分`;
}
