export type PipelineStatus =
  | 'created'
  | 'dispatched'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type PipelineStageOutcome = 'running' | 'completed' | 'failed' | 'rejected';

export type PipelineSource = 'mock-scenario' | 'tauri-ledger';

export interface PipelineCapabilities {
  source: PipelineSource;
  execution: 'simulated' | 'unavailable';
  detail: 'full' | 'ledger';
  lifecycleMutations: 'deferred';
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
  };
}
