import type {
  LoadStageWorkflowInput,
  RestoreStageWorkflowDefaultsInput,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../domain/stageWorkflow';

export interface StageWorkflowService {
  loadWorkflow(input: LoadStageWorkflowInput): Promise<StageWorkflowSnapshot>;
  mutateWorkflow(input: StageWorkflowMutationInput): Promise<StageWorkflowSnapshot>;
  restoreDefaults(input: RestoreStageWorkflowDefaultsInput): Promise<StageWorkflowSnapshot>;
}
