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
  cwd: string;
  taskSummary: string;
}
