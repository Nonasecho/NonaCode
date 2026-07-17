import type { PipelineService, PipelineSummary, CreatePipelineParams } from '../shared/pipeline';

/**
 * Mock 实现的 Pipeline 服务（用于浏览器开发/测试）
 */
export class MockPipelineService implements PipelineService {
  private pipelines: Map<string, PipelineSummary[]> = new Map();

  async queryActive(cwd: string): Promise<PipelineSummary[]> {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return this.pipelines.get(cwd) || [];
  }

  async create(params: CreatePipelineParams): Promise<PipelineSummary> {
    await new Promise((resolve) => setTimeout(resolve, 100));

    const now = new Date().toISOString();
    const pipeline: PipelineSummary = {
      pipeline_id: `mock-pipeline-${Date.now()}`,
      cwd: params.cwd,
      task_summary: params.taskSummary,
      pipeline_status: 'intake',
      stages_snapshot_json: JSON.stringify([
        { id: 'intake', label: '需求整理' },
        { id: 'design', label: '方案设计' },
        { id: 'coding', label: '编码实现' },
        { id: 'review', label: '质量检查' },
      ]),
      created_at: now,
      finished_at: null,
      last_stage_id: 'intake',
      last_model: null,
      last_outcome: null,
      last_started_at: now,
      entry_count: 0,
    };

    const existing = this.pipelines.get(params.cwd) || [];
    this.pipelines.set(params.cwd, [...existing, pipeline]);

    return pipeline;
  }
}
