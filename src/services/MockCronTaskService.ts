import type { CronTaskService } from '../contracts/CronTaskService';
import {
  cloneCronTaskMutationInput,
  cloneCronTaskMutationResult,
  cloneCronTaskSnapshot,
  cronTaskMutationInputValidationError,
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
} from '../domain/cronTask';
import { MockCronTaskStore, type CronTaskStoreTransaction } from '../mocks/MockCronTaskStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const LOAD_DELAY_MS = 45;
const CREATE_DELAY_MS = 80;
const UPDATE_DELAY_MS = 70;
const DELETE_DELAY_MS = 60;
const ENABLEMENT_DELAY_MS = 65;

export class MockCronTaskService implements CronTaskService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockCronTaskStore = new MockCronTaskStore(runtime),
  ) {}

  async load(): Promise<CronTaskSnapshot> {
    const generation = this.store.getGeneration();
    this.runtime.logEvent('cronTask.load');
    await this.runtime.delay(LOAD_DELAY_MS);
    this.maybeThrowRuntimeFailure('cronTask.load');
    this.store.assertGeneration(generation);
    const snapshot = this.store.read();
    const error = cronTaskSnapshotValidationError(snapshot);
    if (error) throw new AppError('IPC_ERROR', 'Cron task service returned invalid data');
    return cloneCronTaskSnapshot(snapshot);
  }

  async create(input: CronTaskCreateInput): Promise<CronTaskMutationResult> {
    const detached = this.validatedInput(input, 'create') as CronTaskCreateInput;
    return this.mutate(
      'cronTask.create',
      CREATE_DELAY_MS,
      () => this.store.beginCreate(detached, this.runtime.nextId('cron-create')),
      (transaction) => this.store.completeCreate(
        transaction as ReturnType<MockCronTaskStore['beginCreate']>,
        this.runtime.nextId('cron-task'),
        this.runtime.isoNow(),
        new Date(this.runtime.now()),
      ),
    );
  }

  async update(input: CronTaskUpdateInput): Promise<CronTaskMutationResult> {
    const detached = this.validatedInput(input, 'update') as CronTaskUpdateInput;
    return this.mutate(
      'cronTask.update',
      UPDATE_DELAY_MS,
      () => this.store.beginUpdate(detached, this.runtime.nextId('cron-update')),
      (transaction) => this.store.completeUpdate(
        transaction as ReturnType<MockCronTaskStore['beginUpdate']>,
        this.runtime.isoNow(),
        new Date(this.runtime.now()),
      ),
    );
  }

  async delete(input: CronTaskDeleteInput): Promise<CronTaskMutationResult> {
    const detached = this.validatedInput(input, 'delete') as CronTaskDeleteInput;
    return this.mutate(
      'cronTask.delete',
      DELETE_DELAY_MS,
      () => this.store.beginDelete(detached, this.runtime.nextId('cron-delete')),
      (transaction) => this.store.completeDelete(
        transaction as ReturnType<MockCronTaskStore['beginDelete']>,
      ),
    );
  }

  async enable(input: CronTaskEnableInput): Promise<CronTaskMutationResult> {
    return this.enablement(input, 'cronTask.enable');
  }

  async disable(input: CronTaskDisableInput): Promise<CronTaskMutationResult> {
    return this.enablement(input, 'cronTask.disable');
  }

  reset(): void {
    this.store.reset();
  }

  private async enablement(
    input: CronTaskEnableInput | CronTaskDisableInput,
    operation: 'cronTask.enable' | 'cronTask.disable',
  ): Promise<CronTaskMutationResult> {
    const detached = this.validatedInput(input, input.action) as CronTaskEnableInput | CronTaskDisableInput;
    return this.mutate(
      operation,
      ENABLEMENT_DELAY_MS,
      () => this.store.beginEnablement(detached, this.runtime.nextId(`cron-${input.action}`)),
      (transaction) => this.store.completeEnablement(
        transaction as ReturnType<MockCronTaskStore['beginEnablement']>,
        this.runtime.isoNow(),
        new Date(this.runtime.now()),
      ),
    );
  }

  private async mutate(
    operation: 'cronTask.create' | 'cronTask.update' | 'cronTask.delete' | 'cronTask.enable' | 'cronTask.disable',
    delayMs: number,
    begin: () => CronTaskStoreTransaction,
    complete: (transaction: CronTaskStoreTransaction) => CronTaskMutationResult,
  ): Promise<CronTaskMutationResult> {
    this.runtime.logEvent(operation);
    let transaction: CronTaskStoreTransaction | null = null;
    try {
      transaction = begin();
      await this.runtime.delay(delayMs);
      this.maybeThrowRuntimeFailure(operation);
      const result = complete(transaction);
      const error = cronTaskMutationResultValidationError(result);
      if (error) throw new AppError('IPC_ERROR', 'Cron task service returned invalid data');
      return cloneCronTaskMutationResult(result);
    } catch (cause) {
      if (transaction) this.store.rollback(transaction);
      throw cause;
    }
  }

  private validatedInput(input: unknown, expectedAction: CronTaskMutationInput['action']): CronTaskMutationInput {
    const error = cronTaskMutationInputValidationError(input);
    if (error || (input as { action?: unknown }).action !== expectedAction) {
      throw new AppError('VALIDATION_ERROR', error ?? 'Cron task mutation action is invalid');
    }
    return cloneCronTaskMutationInput(input as CronTaskMutationInput);
  }

  private maybeThrowRuntimeFailure(operation: string): void {
    try {
      this.runtime.maybeThrow(operation);
    } catch {
      throw new AppError('UNKNOWN_ERROR', 'Cron task operation failed');
    }
  }
}
