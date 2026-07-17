/**
 * Pipeline 相关类型和服务契约
 */

/**
 * Pipeline 摘要信息
 */
export interface PipelineSummary {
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

/**
 * Pipeline 创建参数
 */
export interface CreatePipelineParams {
  cwd: string;
  taskSummary: string;
}

/**
 * Pipeline 服务契约
 */
export interface PipelineService {
  /**
   * 查询指定工作空间的活跃 Pipeline
   */
  queryActive(cwd: string): Promise<PipelineSummary[]>;

  /**
   * 创建新 Pipeline
   */
  create(params: CreatePipelineParams): Promise<PipelineSummary>;
}
