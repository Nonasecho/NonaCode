import type {
  CronTaskCreateInput,
  CronTaskDeleteInput,
  CronTaskDisableInput,
  CronTaskEnableInput,
  CronTaskMutationResult,
  CronTaskSnapshot,
  CronTaskUpdateInput,
} from '../domain/cronTask';

export interface CronTaskService {
  load(): Promise<CronTaskSnapshot>;
  create(input: CronTaskCreateInput): Promise<CronTaskMutationResult>;
  update(input: CronTaskUpdateInput): Promise<CronTaskMutationResult>;
  delete(input: CronTaskDeleteInput): Promise<CronTaskMutationResult>;
  enable(input: CronTaskEnableInput): Promise<CronTaskMutationResult>;
  disable(input: CronTaskDisableInput): Promise<CronTaskMutationResult>;
  reset(): void;
}
