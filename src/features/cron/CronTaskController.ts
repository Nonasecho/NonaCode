import type { CronTaskService } from '../../contracts/CronTaskService';
import {
  cloneCronTaskMutationInput,
  cloneCronTaskMutationResult,
  cloneCronTaskSnapshot,
  cronTaskMutationInputValidationError,
  cronTaskMutationResultCorrespondenceError,
  cronTaskMutationResultValidationError,
  cronTaskSnapshotValidationError,
  type CronTaskCreateInput,
  type CronTaskDeleteInput,
  type CronTaskDisableInput,
  type CronTaskEnableInput,
  type CronTaskMutationInput,
  type CronTaskMutationResult,
  type CronTaskSnapshot,
  type CronTaskUpdateInput,
} from '../../domain/cronTask';
import { AppError } from '../../shared/types';

interface CronTaskOperationScope {
  catalog: boolean;
  taskId: string | null;
}

export class CronTaskController {
  private globalEpoch = 0;
  private loadEpoch = 0;
  private catalogEpoch = 0;
  private readonly taskEpochs = new Map<string, number>();

  constructor(private readonly service: CronTaskService) {}

  cancelLoad(): void {
    this.loadEpoch += 1;
  }

  cancelCatalog(): void {
    this.catalogEpoch += 1;
  }

  cancelTask(taskId: string): void {
    this.taskEpochs.set(taskId, this.taskEpoch(taskId) + 1);
  }

  cancelAll(): void {
    this.globalEpoch += 1;
    this.loadEpoch += 1;
    this.catalogEpoch += 1;
    this.taskEpochs.clear();
  }

  reset(): void {
    this.cancelAll();
    this.service.reset();
  }

  async load(): Promise<CronTaskSnapshot | null> {
    const globalEpoch = this.globalEpoch;
    const epoch = ++this.loadEpoch;
    try {
      const snapshot = await this.service.load();
      if (globalEpoch !== this.globalEpoch || epoch !== this.loadEpoch) return null;
      const error = cronTaskSnapshotValidationError(snapshot);
      if (error) throw new AppError('IPC_ERROR', 'Cron task service returned invalid data');
      return cloneCronTaskSnapshot(snapshot);
    } catch (cause) {
      if (globalEpoch !== this.globalEpoch || epoch !== this.loadEpoch) return null;
      throw cause;
    }
  }

  async create(input: CronTaskCreateInput): Promise<CronTaskMutationResult | null> {
    return this.runOperation(input, { catalog: true, taskId: null }, (detached) => this.service.create(detached));
  }

  async update(input: CronTaskUpdateInput): Promise<CronTaskMutationResult | null> {
    return this.runOperation(input, { catalog: false, taskId: input.taskId }, (detached) => this.service.update(detached));
  }

  async delete(input: CronTaskDeleteInput): Promise<CronTaskMutationResult | null> {
    return this.runOperation(input, { catalog: true, taskId: input.taskId }, (detached) => this.service.delete(detached));
  }

  async enable(input: CronTaskEnableInput): Promise<CronTaskMutationResult | null> {
    return this.runOperation(input, { catalog: false, taskId: input.taskId }, (detached) => this.service.enable(detached));
  }

  async disable(input: CronTaskDisableInput): Promise<CronTaskMutationResult | null> {
    return this.runOperation(input, { catalog: false, taskId: input.taskId }, (detached) => this.service.disable(detached));
  }

  private async runOperation<TInput extends CronTaskMutationInput>(
    input: TInput,
    scope: CronTaskOperationScope,
    execute: (input: TInput) => Promise<CronTaskMutationResult>,
  ): Promise<CronTaskMutationResult | null> {
    const inputError = cronTaskMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneCronTaskMutationInput(input) as TInput;
    const globalEpoch = this.globalEpoch;
    const catalogEpoch = scope.catalog ? ++this.catalogEpoch : this.catalogEpoch;
    const taskEpoch = scope.taskId === null ? null : this.nextTaskEpoch(scope.taskId);
    this.loadEpoch += 1;
    try {
      const result = await execute(detachedInput);
      if (!this.operationIsCurrent(globalEpoch, catalogEpoch, taskEpoch, scope)) return null;
      this.loadEpoch += 1;
      validateResult(detachedInput, result);
      return cloneCronTaskMutationResult(result);
    } catch (cause) {
      if (!this.operationIsCurrent(globalEpoch, catalogEpoch, taskEpoch, scope)) return null;
      this.loadEpoch += 1;
      throw cause;
    }
  }

  private operationIsCurrent(
    globalEpoch: number,
    catalogEpoch: number,
    taskEpoch: number | null,
    scope: CronTaskOperationScope,
  ): boolean {
    return globalEpoch === this.globalEpoch
      && (!scope.catalog || catalogEpoch === this.catalogEpoch)
      && (scope.taskId === null
        || (taskEpoch !== null && taskEpoch === this.taskEpoch(scope.taskId)));
  }

  private nextTaskEpoch(taskId: string): number {
    const next = this.taskEpoch(taskId) + 1;
    this.taskEpochs.set(taskId, next);
    return next;
  }

  private taskEpoch(taskId: string): number {
    return this.taskEpochs.get(taskId) ?? 0;
  }
}

function validateResult(input: CronTaskMutationInput, result: CronTaskMutationResult): void {
  const error = cronTaskMutationResultValidationError(result)
    ?? cronTaskMutationResultCorrespondenceError(input, result);
  if (error) throw new AppError('IPC_ERROR', 'Cron task service returned invalid data');
}
