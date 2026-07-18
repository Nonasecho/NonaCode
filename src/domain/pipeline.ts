export interface PipelineSummary {
  pipelineId: string;
  cwd: string;
  taskSummary: string;
  pipelineStatus: string;
  createdAt: string;
  lastStageId: string | null;
  entryCount: number;
}

export interface CreatePipelineInput {
  cwd: string;
  taskSummary: string;
}
