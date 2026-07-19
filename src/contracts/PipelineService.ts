import type {
  CreatePipelineInput,
  PipelineCapabilities,
  PipelineDetail,
  PipelineSummary,
} from '../domain/pipeline';

export interface PipelineService {
  readonly capabilities: PipelineCapabilities;
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  queryDetail(pipelineId: string): Promise<PipelineDetail>;
  create(input: CreatePipelineInput): Promise<PipelineSummary>;
}
