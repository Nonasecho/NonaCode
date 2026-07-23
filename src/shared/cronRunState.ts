import type {
  CronRun,
  CronRunHandoffResult,
  CronRunSnapshot,
  CronRunStatus,
} from '../domain/cronRun';
import type { CronTask } from '../domain/cronTask';

export type CronRunOperationAction = 'run' | 'retry' | 'handoff';

export interface CronRunOperationState {
  pendingAction: CronRunOperationAction | null;
  error: string | null;
  retryAvailable: boolean;
}

export interface CronRunState {
  snapshot: CronRunSnapshot | null;
  statusFilter: CronRunStatus | null;
  loading: boolean;
  loadError: string | null;
  showingRetainedData: boolean;
  operations: Readonly<Record<string, CronRunOperationState>>;
  feedback: string | null;
  handoffReceipt: CronRunHandoffResult | null;
  refresh(): Promise<boolean>;
  setStatusFilter(status: CronRunStatus | null): void;
  runTask(task: Pick<CronTask, 'id' | 'revision'>, catalogRevision: number): Promise<boolean>;
  retryRun(run: CronRun, task: Pick<CronTask, 'id' | 'revision'>, catalogRevision: number): Promise<boolean>;
  handoffRun(run: CronRun): Promise<boolean>;
  clearOperation(id: string): void;
  clearFeedback(): void;
  clearHandoffReceipt(): void;
}

export const EMPTY_CRON_RUN_OPERATION: CronRunOperationState = Object.freeze({
  pendingAction: null,
  error: null,
  retryAvailable: false,
});

export function pendingCronRunOperation(action: CronRunOperationAction): CronRunOperationState {
  return { pendingAction: action, error: null, retryAvailable: false };
}

export function failedCronRunOperation(error: string): CronRunOperationState {
  return { pendingAction: null, error, retryAvailable: false };
}
