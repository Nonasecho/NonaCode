import type {
  CronTaskDraft,
  CronTaskMutationAction,
  CronTaskSnapshot,
} from '../domain/cronTask';

export type CronTaskTargetAction = Exclude<CronTaskMutationAction, 'create'>;

export interface CronTaskTargetOperationState {
  pendingAction: CronTaskTargetAction | null;
  failedAction: CronTaskTargetAction | null;
  error: string | null;
  retryAvailable: boolean;
}

export interface CronTaskState {
  snapshot: CronTaskSnapshot | null;
  selectedTaskId: string | null;
  loading: boolean;
  loadError: string | null;
  showingRetainedData: boolean;
  createPending: boolean;
  createError: string | null;
  targetOperations: Readonly<Record<string, CronTaskTargetOperationState>>;
  feedback: string | null;
  draftResetVersion: number;
  refresh(): Promise<boolean>;
  selectTask(taskId: string): void;
  createTask(draft: CronTaskDraft, enabled: boolean): Promise<boolean>;
  updateTask(taskId: string, draft: CronTaskDraft): Promise<boolean>;
  deleteTask(taskId: string): Promise<boolean>;
  setTaskEnabled(taskId: string, enabled: boolean): Promise<boolean>;
  retryTaskOperation(taskId: string): Promise<boolean>;
  reconcileSnapshot?(snapshot: CronTaskSnapshot): void;
  clearLoadError(): void;
  clearCreateError(): void;
  clearTaskError(taskId: string): void;
  clearFeedback(): void;
}

export const EMPTY_CRON_TASK_TARGET_OPERATION: CronTaskTargetOperationState = Object.freeze({
  pendingAction: null,
  failedAction: null,
  error: null,
  retryAvailable: false,
});

export function createCronTaskTargetOperationState(
  pendingAction: CronTaskTargetAction | null,
  failedAction: CronTaskTargetAction | null = null,
  error: string | null = null,
  retryAvailable = false,
): CronTaskTargetOperationState {
  return { pendingAction, failedAction, error, retryAvailable };
}
