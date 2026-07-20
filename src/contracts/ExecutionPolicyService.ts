import type {
  ExecutionPolicySnapshot,
  LoadExecutionPolicyInput,
  RestoreExecutionPolicyDefaultsInput,
  UpdateStageExecutionPolicyInput,
} from '../domain/executionPolicy';

export interface ExecutionPolicyService {
  loadPolicy(input: LoadExecutionPolicyInput): Promise<ExecutionPolicySnapshot>;
  updateStagePolicy(input: UpdateStageExecutionPolicyInput): Promise<ExecutionPolicySnapshot>;
  restorePolicyDefaults(input: RestoreExecutionPolicyDefaultsInput): Promise<ExecutionPolicySnapshot>;
}
