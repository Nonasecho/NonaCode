export interface PipelineSummaryIpcDto {
  pipeline_id: string;
  cwd: string;
  task_summary: string;
  pipeline_status: string;
  stages_snapshot_json: string | null;
  created_at: string;
  finished_at: string | null;
  last_stage_id: string | null;
  last_model: string | null;
  last_outcome: string | null;
  last_started_at: string | null;
  entry_count: number;
}

export interface QueryActivePipelinesIpcArgs extends Record<string, unknown> {
  cwd: string;
}

export interface CreatePipelineIpcArgs extends Record<string, unknown> {
  expectedWorkspacePath: string;
  taskSummary: string;
  stagesSnapshotJson: string | null;
}

export interface StartPipelineIpcArgs extends Record<string, unknown> {
  pipelineId: string;
}

export interface AppendStageEntryIpcArgs extends Record<string, unknown> {
  pipelineId: string;
  stageId: string;
  subagentRunId: string | null;
  providerId: string | null;
  model: string | null;
}

export interface QueryPipelineDetailIpcArgs extends Record<string, unknown> {
  pipelineId: string;
}

export interface PipelineRecordIpcDto {
  pipeline_id: string;
  cwd: string;
  task_summary: string;
  pipeline_status: string;
  stages_snapshot_json: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface PipelineLedgerEntryIpcDto {
  id: number;
  pipeline_id: string;
  stage_id: string;
  subagent_run_id: string | null;
  provider_id: string | null;
  model: string | null;
  started_at: string;
  ended_at: string | null;
  outcome: string;
  summary: string | null;
  retry_count: number;
}

export interface PipelineDetailIpcDto {
  pipeline: PipelineRecordIpcDto;
  entries: PipelineLedgerEntryIpcDto[];
  /** True when the backend dropped older entries because the read is bounded. */
  has_more: boolean;
}

export interface QueryPipelineLifecycleIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    pipelineId: string;
  };
}

export interface MutatePipelineLifecycleIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    pipelineId: string;
    expectedRevision: number;
    action: string;
    rejectionReason: string | null;
  };
}

export interface PipelineLifecycleSnapshotIpcDto {
  workspacePath: string;
  pipelineId: string;
  phase: string;
  revision: number;
  activeStageId: string | null;
  availableActions: string[];
  rejectionReason: string | null;
  appliedAt: string | null;
}

export interface PipelineLifecycleMutationResultIpcDto {
  workspacePath: string;
  summary: PipelineSummaryIpcDto;
  detail: PipelineDetailIpcDto;
  lifecycle: PipelineLifecycleSnapshotIpcDto;
}
