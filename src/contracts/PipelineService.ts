import type {
  CreatePipelineInput,
  PipelineCapabilities,
  PipelineDetail,
  PipelineLifecycleMutationInput,
  PipelineLifecycleMutationResult,
  PipelineLifecycleScopeInput,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../domain/pipeline';

export interface PipelineService {
  readonly capabilities: PipelineCapabilities;
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  queryDetail(pipelineId: string): Promise<PipelineDetail>;
  queryLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot>;
  mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult>;
  create(input: CreatePipelineInput): Promise<PipelineSummary>;
}
