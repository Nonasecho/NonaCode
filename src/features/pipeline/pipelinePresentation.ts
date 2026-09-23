import type {
  PipelineCapabilities,
  PipelineLifecycleAction,
  PipelineLifecyclePhase,
  PipelineStageOutcome,
  PipelineStatus,
} from '../../domain/pipeline';

export type PipelineTone = 'slate' | 'sky' | 'emerald' | 'amber' | 'rose';

export interface PipelinePresentation {
  labelKey: string;
  tone: PipelineTone;
}

const PIPELINE_STATUS_CATALOG: Readonly<Record<PipelineStatus, PipelinePresentation>> = {
  created: { labelKey: 'pipeline.status.created', tone: 'slate' },
  dispatched: { labelKey: 'pipeline.status.dispatched', tone: 'sky' },
  running: { labelKey: 'pipeline.status.running', tone: 'emerald' },
  completed: { labelKey: 'pipeline.status.completed', tone: 'emerald' },
  failed: { labelKey: 'pipeline.status.failed', tone: 'rose' },
  cancelled: { labelKey: 'pipeline.status.cancelled', tone: 'slate' },
};

const PIPELINE_STAGE_CATALOG: Readonly<Record<string, PipelinePresentation>> = {
  intake: { labelKey: 'pipeline.stage.intake', tone: 'sky' },
  design: { labelKey: 'pipeline.stage.design', tone: 'amber' },
  coding: { labelKey: 'pipeline.stage.coding', tone: 'emerald' },
  review: { labelKey: 'pipeline.stage.review', tone: 'rose' },
  apply: { labelKey: 'pipeline.stage.apply', tone: 'emerald' },
};

const PIPELINE_LIFECYCLE_PHASE_CATALOG: Readonly<Record<PipelineLifecyclePhase, PipelinePresentation>> = {
  idle: { labelKey: 'pipeline.phase.idle', tone: 'slate' },
  executing: { labelKey: 'pipeline.phase.executing', tone: 'sky' },
  reviewing: { labelKey: 'pipeline.phase.reviewing', tone: 'amber' },
  rejected: { labelKey: 'pipeline.phase.rejected', tone: 'rose' },
  retrying: { labelKey: 'pipeline.phase.retrying', tone: 'sky' },
  completed: { labelKey: 'pipeline.phase.completed', tone: 'emerald' },
  applied: { labelKey: 'pipeline.phase.applied', tone: 'emerald' },
};

const PIPELINE_OUTCOME_CATALOG: Readonly<Record<PipelineStageOutcome, PipelinePresentation>> = {
  running: { labelKey: 'pipeline.outcome.running', tone: 'sky' },
  completed: { labelKey: 'pipeline.outcome.completed', tone: 'emerald' },
  failed: { labelKey: 'pipeline.outcome.failed', tone: 'rose' },
  rejected: { labelKey: 'pipeline.outcome.rejected', tone: 'amber' },
};

export function pipelineStatusPresentation(status: PipelineStatus): PipelinePresentation {
  return PIPELINE_STATUS_CATALOG[status];
}

export function pipelineStagePresentation(stageId: string | null): PipelinePresentation {
  if (!stageId) {
    return { labelKey: 'pipeline.stage.waiting', tone: 'slate' };
  }
  return PIPELINE_STAGE_CATALOG[stageId] ?? { labelKey: stageId, tone: 'slate' };
}

export function pipelineOutcomePresentation(outcome: PipelineStageOutcome): PipelinePresentation {
  return PIPELINE_OUTCOME_CATALOG[outcome];
}

export function pipelineLifecyclePhasePresentation(phase: PipelineLifecyclePhase): PipelinePresentation {
  return { ...PIPELINE_LIFECYCLE_PHASE_CATALOG[phase] };
}

export function pipelineLifecycleActionPresentation(
  action: PipelineLifecycleAction,
  phase: PipelineLifecyclePhase,
): PipelinePresentation {
  if (action === 'complete-stage') {
    return phase === 'reviewing'
      ? { labelKey: 'pipeline.action.completeReview', tone: 'emerald' }
      : { labelKey: 'pipeline.action.completeStage', tone: 'emerald' };
  }
  if (action === 'reject-review') return { labelKey: 'pipeline.action.rejectReview', tone: 'rose' };
  if (action === 'retry-stage') return { labelKey: 'pipeline.action.retryStage', tone: 'sky' };
  return { labelKey: 'pipeline.action.applyResult', tone: 'emerald' };
}

export function pipelineLifecycleCapabilityPresentation(capabilities: PipelineCapabilities): {
  label: string;
  description: string;
} {
  return capabilities.lifecycleMutations === 'simulated'
    ? {
        label: 'Mock 生命周期控制',
        description: '操作只推进确定性内存场景，不会执行真实 Agent、写入工作空间或修改 Git。',
      }
    : {
        label: '生命周期控制不可用',
        description: 'Tauri Ledger 当前仅支持读取记录，不提供审查、重试、完成或 Apply 写入。',
      };
}
