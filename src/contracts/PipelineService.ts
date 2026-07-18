import type { CreatePipelineInput, PipelineSummary } from '../domain/pipeline';

export interface PipelineService {
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  create(input: CreatePipelineInput): Promise<PipelineSummary>;
}
