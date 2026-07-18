import type { CreatePipelineInput, PipelineDetail, PipelineSummary } from '../domain/pipeline';

export interface PipelineService {
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  queryDetail(pipelineId: string): Promise<PipelineDetail>;
  create(input: CreatePipelineInput): Promise<PipelineSummary>;
}
