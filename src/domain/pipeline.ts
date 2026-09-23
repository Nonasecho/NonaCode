export type PipelineStatus =
  | 'created'
  | 'dispatched'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type PipelineStageOutcome = 'running' | 'completed' | 'failed' | 'rejected';

export type PipelineSource = 'mock-scenario' | 'tauri-ledger';

export type PipelineLifecyclePhase =
  | 'idle'
  | 'executing'
  | 'reviewing'
  | 'rejected'
  | 'retrying'
  | 'completed'
  | 'applied';

export type PipelineLifecycleAction =
  | 'complete-stage'
  | 'reject-review'
  | 'retry-stage'
  | 'apply-result';

export const PIPELINE_REJECTION_REASON_MAX_LENGTH = 500;

const PIPELINE_LIFECYCLE_ACTIONS: Readonly<Record<PipelineLifecyclePhase, readonly PipelineLifecycleAction[]>> = {
  idle: [],
  executing: ['complete-stage'],
  reviewing: ['complete-stage', 'reject-review'],
  rejected: ['retry-stage'],
  retrying: ['complete-stage'],
  completed: ['apply-result'],
  applied: [],
};

export interface PipelineCapabilities {
  source: PipelineSource;
  execution: 'simulated' | 'unavailable';
  detail: 'full' | 'ledger';
  lifecycleMutations: 'simulated' | 'unavailable';
}

export interface PipelineSummary {
  pipelineId: string;
  cwd: string;
  taskSummary: string;
  pipelineStatus: PipelineStatus;
  createdAt: string;
  lastStageId: string | null;
  entryCount: number;
}

export interface CreatePipelineInput {
  cwd: string;
  taskSummary: string;
  stagesSnapshotJson?: string | null;
}

export interface PipelineRecord {
  pipelineId: string;
  cwd: string;
  taskSummary: string;
  pipelineStatus: PipelineStatus;
  stagesSnapshotJson: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface PipelineLedgerEntry {
  id: number;
  pipelineId: string;
  stageId: string;
  subagentRunId: string | null;
  providerId: string | null;
  model: string | null;
  startedAt: string;
  endedAt: string | null;
  outcome: PipelineStageOutcome;
  summary: string | null;
  retryCount: number;
}

export interface PipelineDetail {
  pipeline: PipelineRecord;
  entries: PipelineLedgerEntry[];
  /**
   * True when the backend dropped older ledger entries because the pipeline has
   * more history than one bounded read returns. `entries` is still oldest-first
   * and still ends on the newest entry, so the summary/lifecycle invariants
   * hold; only the oldest history is missing. Optional because the Mock adapter
   * and the fixtures never truncate.
   */
  hasMore?: boolean;
}

export interface PipelineLifecycleScopeInput {
  workspacePath: string;
  pipelineId: string;
}

export interface PipelineLifecycleSnapshot extends PipelineLifecycleScopeInput {
  phase: PipelineLifecyclePhase;
  revision: number;
  activeStageId: string | null;
  availableActions: PipelineLifecycleAction[];
  rejectionReason: string | null;
  appliedAt: string | null;
}

export interface PipelineLifecycleMutationInput extends PipelineLifecycleScopeInput {
  expectedRevision: number;
  action: PipelineLifecycleAction;
  rejectionReason: string | null;
}

export interface PipelineLifecycleMutationResult {
  workspacePath: string;
  summary: PipelineSummary;
  detail: PipelineDetail;
  lifecycle: PipelineLifecycleSnapshot;
}

export function pipelineLifecycleActionsForPhase(phase: PipelineLifecyclePhase): PipelineLifecycleAction[] {
  return [...PIPELINE_LIFECYCLE_ACTIONS[phase]];
}

export function pipelineLifecycleScopeInput(
  workspacePath: string,
  pipelineId: string,
): PipelineLifecycleScopeInput {
  return { workspacePath, pipelineId };
}

export function pipelineLifecycleMutationInput(
  workspacePath: string,
  pipelineId: string,
  expectedRevision: number,
  action: PipelineLifecycleAction,
  rejectionReason: string | null = null,
): PipelineLifecycleMutationInput {
  return {
    workspacePath,
    pipelineId,
    expectedRevision,
    action,
    rejectionReason: rejectionReason?.trim() ?? null,
  };
}

export function clonePipelineSummary(summary: PipelineSummary): PipelineSummary {
  return { ...summary };
}

export function clonePipelineLedgerEntry(entry: PipelineLedgerEntry): PipelineLedgerEntry {
  return { ...entry };
}

export function clonePipelineDetail(detail: PipelineDetail): PipelineDetail {
  return {
    pipeline: { ...detail.pipeline },
    entries: detail.entries.map(clonePipelineLedgerEntry),
    // Must be carried over: the controller clones every detail it returns, and a
    // dropped flag would hide the truncation notice from the UI.
    hasMore: detail.hasMore,
  };
}

export function clonePipelineLifecycleSnapshot(
  snapshot: PipelineLifecycleSnapshot,
): PipelineLifecycleSnapshot {
  return {
    ...snapshot,
    availableActions: [...snapshot.availableActions],
  };
}

export function clonePipelineLifecycleMutationResult(
  result: PipelineLifecycleMutationResult,
): PipelineLifecycleMutationResult {
  return {
    workspacePath: result.workspacePath,
    summary: clonePipelineSummary(result.summary),
    detail: clonePipelineDetail(result.detail),
    lifecycle: clonePipelineLifecycleSnapshot(result.lifecycle),
  };
}

export function pipelineLifecycleMutationInputValidationError(
  input: PipelineLifecycleMutationInput,
): string | null {
  if (!canonicalText(input.workspacePath)) return 'Pipeline lifecycle workspace path is required';
  if (!canonicalText(input.pipelineId)) return 'Pipeline lifecycle Pipeline ID is required';
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) {
    return 'Pipeline lifecycle expected revision must be positive';
  }
  if (input.action === 'reject-review') {
    if (!canonicalText(input.rejectionReason ?? '')) return 'Pipeline rejection reason is required';
    if (input.rejectionReason !== input.rejectionReason?.trim()) return 'Pipeline rejection reason must be trimmed';
    if ((input.rejectionReason?.length ?? 0) > PIPELINE_REJECTION_REASON_MAX_LENGTH) {
      return 'Pipeline rejection reason is too long';
    }
  } else if (input.rejectionReason !== null) {
    return 'Only review rejection may include a rejection reason';
  }
  return null;
}

export function pipelineLifecycleSnapshotValidationError(
  snapshot: PipelineLifecycleSnapshot,
  input: PipelineLifecycleScopeInput,
): string | null {
  if (snapshot.workspacePath !== input.workspacePath || snapshot.pipelineId !== input.pipelineId) {
    return 'Pipeline lifecycle scope does not match the request';
  }
  if (!Number.isInteger(snapshot.revision) || snapshot.revision < 1) {
    return 'Pipeline lifecycle revision must be positive';
  }
  const expectedActions = pipelineLifecycleActionsForPhase(snapshot.phase);
  if (
    new Set(snapshot.availableActions).size !== snapshot.availableActions.length
    || snapshot.availableActions.length !== expectedActions.length
    || snapshot.availableActions.some((action, index) => action !== expectedActions[index])
  ) {
    return 'Pipeline lifecycle actions do not match its phase';
  }
  const requiresActiveStage = snapshot.phase === 'executing'
    || snapshot.phase === 'reviewing'
    || snapshot.phase === 'rejected'
    || snapshot.phase === 'retrying';
  if (requiresActiveStage ? !canonicalText(snapshot.activeStageId ?? '') : snapshot.activeStageId !== null) {
    return 'Pipeline lifecycle active Stage does not match its phase';
  }
  if (snapshot.rejectionReason !== null) {
    if (!canonicalText(snapshot.rejectionReason) || snapshot.rejectionReason !== snapshot.rejectionReason.trim()) {
      return 'Pipeline lifecycle rejection reason is invalid';
    }
    if (snapshot.rejectionReason.length > PIPELINE_REJECTION_REASON_MAX_LENGTH) {
      return 'Pipeline lifecycle rejection reason is too long';
    }
  }
  if (snapshot.phase === 'rejected' && snapshot.rejectionReason === null) {
    return 'Rejected Pipeline lifecycle requires a rejection reason';
  }
  if (snapshot.phase === 'applied') {
    if (!validTimestamp(snapshot.appliedAt)) return 'Applied Pipeline lifecycle requires an applied timestamp';
  } else if (snapshot.appliedAt !== null) {
    return 'Only applied Pipeline lifecycle may include an applied timestamp';
  }
  return null;
}

export function pipelineLifecycleMutationResultValidationError(
  result: PipelineLifecycleMutationResult,
  input: PipelineLifecycleMutationInput,
): string | null {
  if (result.workspacePath !== input.workspacePath) {
    return 'Pipeline lifecycle mutation result belongs to another workspace';
  }
  const lifecycleError = pipelineLifecycleSnapshotValidationError(result.lifecycle, input);
  if (lifecycleError) return lifecycleError;
  if (result.lifecycle.revision !== input.expectedRevision + 1) {
    return 'Pipeline lifecycle mutation revision did not advance exactly once';
  }
  if (
    result.summary.pipelineId !== input.pipelineId
    || result.detail.pipeline.pipelineId !== input.pipelineId
    || result.summary.cwd !== input.workspacePath
    || result.detail.pipeline.cwd !== input.workspacePath
  ) {
    return 'Pipeline lifecycle mutation result identities are inconsistent';
  }
  if (result.detail.entries.some((entry) => entry.pipelineId !== input.pipelineId)) {
    return 'Pipeline lifecycle mutation detail contains another Pipeline';
  }
  if (new Set(result.detail.entries.map((entry) => entry.id)).size !== result.detail.entries.length) {
    return 'Pipeline lifecycle mutation detail entry IDs must be unique';
  }
  const lastEntry = result.detail.entries.at(-1) ?? null;
  if (
    result.summary.taskSummary !== result.detail.pipeline.taskSummary
    || result.summary.pipelineStatus !== result.detail.pipeline.pipelineStatus
    || result.summary.createdAt !== result.detail.pipeline.createdAt
    || result.summary.lastStageId !== (lastEntry?.stageId ?? null)
    || result.summary.entryCount !== result.detail.entries.length
  ) {
    return 'Pipeline lifecycle mutation summary does not match its detail';
  }
  if (
    result.lifecycle.activeStageId !== null
    && (
      lastEntry === null
      || lastEntry.stageId !== result.lifecycle.activeStageId
    )
  ) {
    return 'Pipeline lifecycle active Stage does not match its latest detail entry';
  }
  if (result.lifecycle.phase === 'rejected') {
    if (lastEntry?.outcome !== 'rejected' || lastEntry.endedAt === null) {
      return 'Rejected Pipeline lifecycle requires a rejected latest detail entry';
    }
  } else if (
    result.lifecycle.phase === 'executing'
    || result.lifecycle.phase === 'reviewing'
    || result.lifecycle.phase === 'retrying'
  ) {
    if (lastEntry?.outcome !== 'running' || lastEntry.endedAt !== null) {
      return 'Active Pipeline lifecycle requires a running latest detail entry';
    }
  }
  if (result.lifecycle.phase === 'completed' || result.lifecycle.phase === 'applied') {
    if (
      result.detail.pipeline.pipelineStatus !== 'completed'
      || !validTimestamp(result.detail.pipeline.finishedAt)
      || lastEntry?.outcome !== 'completed'
      || lastEntry.endedAt === null
    ) {
      return 'Finished Pipeline lifecycle does not match its detail completion state';
    }
  }
  if (
    result.lifecycle.phase === 'applied'
    && (
      lastEntry?.stageId !== 'apply'
      || lastEntry.startedAt !== result.lifecycle.appliedAt
      || lastEntry.endedAt !== result.lifecycle.appliedAt
    )
  ) {
    return 'Applied Pipeline lifecycle requires a matching Apply receipt entry';
  }
  if (input.action === 'reject-review' && result.lifecycle.phase !== 'rejected') {
    return 'Review rejection must produce a rejected lifecycle';
  }
  if (input.action === 'retry-stage' && result.lifecycle.phase !== 'retrying') {
    return 'Stage retry must produce a retrying lifecycle';
  }
  if (input.action === 'apply-result' && result.lifecycle.phase !== 'applied') {
    return 'Apply must produce an applied lifecycle';
  }
  if (
    input.action === 'complete-stage'
    && result.lifecycle.phase !== 'executing'
    && result.lifecycle.phase !== 'reviewing'
    && result.lifecycle.phase !== 'completed'
  ) {
    return 'Stage completion produced an invalid lifecycle phase';
  }
  return null;
}

function canonicalText(value: string): boolean {
  return value.trim().length > 0 && value === value.trim();
}

function validTimestamp(value: string | null): boolean {
  return value !== null && !Number.isNaN(new Date(value).getTime());
}
