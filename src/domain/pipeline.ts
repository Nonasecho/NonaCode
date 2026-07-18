export type PipelineStatus =
  | 'intake'
  | 'created'
  | 'dispatched'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type PipelineStageOutcome = 'running' | 'completed' | 'failed' | 'rejected';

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
}
