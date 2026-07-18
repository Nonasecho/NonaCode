import type { PipelineService } from '../contracts/PipelineService';
import type { CreatePipelineInput, PipelineSummary } from '../domain/pipeline';

export class MockPipelineService implements PipelineService {
  private pipelines: Map<string, PipelineSummary[]> = new Map();

  async queryActive(cwd: string): Promise<PipelineSummary[]> {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return this.pipelines.get(cwd) || [];
  }

  async create(params: CreatePipelineInput): Promise<PipelineSummary> {
    await new Promise((resolve) => setTimeout(resolve, 100));

    const now = new Date().toISOString();
    const fixture = {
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
    const pipeline: PipelineSummary = {
      pipelineId: fixture.pipeline_id,
      cwd: fixture.cwd,
      taskSummary: fixture.task_summary,
      pipelineStatus: fixture.pipeline_status,
      createdAt: fixture.created_at,
      lastStageId: fixture.last_stage_id,
      entryCount: fixture.entry_count,
    };

    const existing = this.pipelines.get(params.cwd) || [];
    this.pipelines.set(params.cwd, [...existing, pipeline]);

    return pipeline;
  }
}
