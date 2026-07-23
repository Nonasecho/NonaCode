import type {
  CronRunHandoffInput,
  CronRunHandoffResult,
  CronRunInput,
  CronRunMutationResult,
  CronRunRetryInput,
  CronRunSnapshot,
} from '../domain/cronRun';

export interface CronRunService {
  load(taskId?: string | null, status?: 'succeeded' | 'failed' | null): Promise<CronRunSnapshot>;
  run(input: CronRunInput): Promise<CronRunMutationResult>;
  retry(input: CronRunRetryInput): Promise<CronRunMutationResult>;
  handoff(input: CronRunHandoffInput): Promise<CronRunHandoffResult>;
  reset(): void;
}
