import type { CronRunService } from '../../contracts/CronRunService';
import {
  cloneCronRunHandoffInput,
  cloneCronRunHandoffResult,
  cloneCronRunMutationInput,
  cloneCronRunMutationResult,
  createCronRunFilter,
  cronRunCorrespondenceError,
  cronRunHandoffCorrespondenceError,
  cronRunHandoffInputValidationError,
  cronRunHandoffResultValidationError,
  cronRunInputValidationError,
  cronRunMutationResultValidationError,
  cronRunSnapshotValidationError,
  type CronRunHandoffInput,
  type CronRunHandoffResult,
  type CronRunMutationInput,
  type CronRunMutationResult,
  type CronRunSnapshot,
} from '../../domain/cronRun';
import { AppError } from '../../shared/types';

export class CronRunController {
  private globalEpoch = 0;
  private loadEpoch = 0;
  private readonly taskEpochs = new Map<string, number>();
  private readonly runEpochs = new Map<string, number>();

  constructor(private readonly service: CronRunService) {}

  cancelTask(taskId: string): void {
    this.taskEpochs.set(taskId, this.taskEpoch(taskId) + 1);
  }

  cancelRun(runId: string): void {
    this.runEpochs.set(runId, this.runEpoch(runId) + 1);
  }

  cancelAll(): void {
    this.globalEpoch += 1;
    this.loadEpoch += 1;
    this.taskEpochs.clear();
    this.runEpochs.clear();
  }

  reset(): void {
    this.cancelAll();
    this.service.reset();
  }

  async load(taskId: string | null = null, status: 'succeeded' | 'failed' | null = null): Promise<CronRunSnapshot | null> {
    const filter = createCronRunFilter(taskId, status);
    const globalEpoch = this.globalEpoch;
    const epoch = ++this.loadEpoch;
    try {
      const snapshot = await this.service.load(filter.taskId, filter.status);
      if (globalEpoch !== this.globalEpoch || epoch !== this.loadEpoch) return null;
      const error = cronRunSnapshotValidationError(snapshot);
      if (error) throw new AppError('IPC_ERROR', 'Cron run service returned invalid data');
      return snapshot;
    } catch (cause) {
      if (globalEpoch !== this.globalEpoch || epoch !== this.loadEpoch) return null;
      throw cause;
    }
  }

  async run(input: import('../../domain/cronRun').CronRunInput): Promise<CronRunMutationResult | null> {
    return this.mutate(input, input.taskId, (detached) => this.service.run(detached));
  }

  async retry(input: import('../../domain/cronRun').CronRunRetryInput): Promise<CronRunMutationResult | null> {
    return this.mutate(input, input.taskId, (detached) => this.service.retry(detached));
  }

  async handoff(input: CronRunHandoffInput): Promise<CronRunHandoffResult | null> {
    const inputError = cronRunHandoffInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = cloneCronRunHandoffInput(input);
    const globalEpoch = this.globalEpoch;
    const epoch = this.nextRunEpoch(input.runId);
    this.loadEpoch += 1;
    try {
      const result = await this.service.handoff(detached);
      if (globalEpoch !== this.globalEpoch || epoch !== this.runEpoch(input.runId)) return null;
      this.loadEpoch += 1;
      const error = cronRunHandoffResultValidationError(result)
        ?? cronRunHandoffCorrespondenceError(detached, result);
      if (error) throw new AppError('IPC_ERROR', 'Cron run handoff returned invalid data');
      return cloneCronRunHandoffResult(result);
    } catch (cause) {
      if (globalEpoch !== this.globalEpoch || epoch !== this.runEpoch(input.runId)) return null;
      this.loadEpoch += 1;
      throw cause;
    }
  }

  private async mutate<TInput extends CronRunMutationInput>(
    input: TInput,
    taskId: string,
    execute: (input: TInput) => Promise<CronRunMutationResult>,
  ): Promise<CronRunMutationResult | null> {
    const inputError = cronRunInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = cloneCronRunMutationInput(input) as TInput;
    const globalEpoch = this.globalEpoch;
    const epoch = this.nextTaskEpoch(taskId);
    this.loadEpoch += 1;
    try {
      const result = await execute(detached);
      if (globalEpoch !== this.globalEpoch || epoch !== this.taskEpoch(taskId)) return null;
      this.loadEpoch += 1;
      const error = cronRunMutationResultValidationError(result)
        ?? cronRunCorrespondenceError(detached, result);
      if (error) throw new AppError('IPC_ERROR', 'Cron run service returned invalid data');
      return cloneCronRunMutationResult(result);
    } catch (cause) {
      if (globalEpoch !== this.globalEpoch || epoch !== this.taskEpoch(taskId)) return null;
      this.loadEpoch += 1;
      throw cause;
    }
  }

  private nextTaskEpoch(taskId: string): number {
    const next = this.taskEpoch(taskId) + 1;
    this.taskEpochs.set(taskId, next);
    return next;
  }

  private taskEpoch(taskId: string): number {
    return this.taskEpochs.get(taskId) ?? 0;
  }

  private nextRunEpoch(runId: string): number {
    const next = this.runEpoch(runId) + 1;
    this.runEpochs.set(runId, next);
    return next;
  }

  private runEpoch(runId: string): number {
    return this.runEpochs.get(runId) ?? 0;
  }
}
