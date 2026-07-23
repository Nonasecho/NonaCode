import {
  CRON_TASK_CAPABILITIES,
  cloneCronTask,
  cloneCronTaskDraft,
  cloneCronTaskMutationInput,
  cloneCronTaskMutationResult,
  cloneCronTaskSnapshot,
  cronTaskFromDraft,
  cronTaskMutationInputValidationError,
  cronTaskMutationResultValidationError,
  cronTaskSnapshotValidationError,
  projectCronTaskNextRunAt,
  type CronTask,
  type CronTaskCreateInput,
  type CronTaskDeleteInput,
  type CronTaskDisableInput,
  type CronTaskEnableInput,
  type CronTaskMutationInput,
  type CronTaskMutationResult,
  type CronTaskSnapshot,
  type CronTaskUpdateInput,
} from '../domain/cronTask';
import { AppError } from '../shared/types';
import { createCronTaskFixture } from './fixtures/cronTaskFixtures';
import type { ScenarioRuntimeLike } from './scenarioRuntime';

interface CronTaskStoreState {
  catalogRevision: number;
  tasks: CronTask[];
}

interface CronTaskTransactionBase {
  operationId: string;
  generation: number;
}

export interface CronTaskCreateTransaction extends CronTaskTransactionBase {
  kind: 'create';
  input: CronTaskCreateInput;
}

export interface CronTaskUpdateTransaction extends CronTaskTransactionBase {
  kind: 'update';
  input: CronTaskUpdateInput;
}

export interface CronTaskDeleteTransaction extends CronTaskTransactionBase {
  kind: 'delete';
  input: CronTaskDeleteInput;
}

export interface CronTaskEnablementTransaction extends CronTaskTransactionBase {
  kind: 'enable' | 'disable';
  input: CronTaskEnableInput | CronTaskDisableInput;
}

export type CronTaskStoreTransaction =
  | CronTaskCreateTransaction
  | CronTaskUpdateTransaction
  | CronTaskDeleteTransaction
  | CronTaskEnablementTransaction;

type CronTaskFixtureFactory = (reference: Date) => CronTaskSnapshot;

export class MockCronTaskStore {
  private state: CronTaskStoreState;
  private generation = 0;
  private activeMembership: CronTaskCreateTransaction | CronTaskDeleteTransaction | null = null;
  private readonly activeTargets = new Map<string, Exclude<CronTaskStoreTransaction, CronTaskCreateTransaction>>();

  constructor(
    private readonly runtime: Pick<ScenarioRuntimeLike, 'now'>,
    private readonly fixtureFactory: CronTaskFixtureFactory = createCronTaskFixture,
  ) {
    this.state = this.createFixtureState();
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Cron task state changed during the operation');
    }
  }

  read(): CronTaskSnapshot {
    return cloneCronTaskSnapshot(this.snapshotForState(this.state));
  }

  hasActiveMembershipOperation(): boolean {
    return this.activeMembership !== null;
  }

  hasActiveTargetOperation(taskId: string): boolean {
    return this.activeTargets.has(taskId);
  }

  beginCreate(input: CronTaskCreateInput, operationId: string): CronTaskCreateTransaction {
    this.assertInput(input, 'create');
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    this.assertCatalogRevision(input.expectedCatalogRevision);
    this.assertUniqueName(input.draft.name, null);
    const transaction: CronTaskCreateTransaction = {
      kind: 'create',
      operationId,
      generation: this.generation,
      input: cloneCronTaskMutationInput(input) as CronTaskCreateInput,
    };
    this.activeMembership = cloneTransaction(transaction) as CronTaskCreateTransaction;
    return cloneTransaction(transaction) as CronTaskCreateTransaction;
  }

  completeCreate(
    transaction: CronTaskCreateTransaction,
    taskId: string,
    timestamp: string,
    reference: Date,
  ): CronTaskMutationResult {
    this.assertCurrentMembership(transaction);
    this.assertCatalogRevision(transaction.input.expectedCatalogRevision);
    this.assertUniqueName(transaction.input.draft.name, null);
    if (this.state.tasks.some((task) => task.id === taskId)) {
      throw new AppError('VALIDATION_ERROR', 'Cron task identity already exists');
    }
    const created = cronTaskFromDraft(
      taskId,
      transaction.input.draft,
      transaction.input.enabled,
      timestamp,
      reference,
    );
    const next = cloneState(this.state);
    next.catalogRevision += 1;
    next.tasks.push(created);
    this.assertValidState(next);
    this.state = next;
    this.activeMembership = null;
    return this.result('create', created.id);
  }

  beginUpdate(input: CronTaskUpdateInput, operationId: string): CronTaskUpdateTransaction {
    this.assertInput(input, 'update');
    this.assertOperationId(operationId);
    this.assertTargetAvailable(input.taskId);
    this.assertCatalogRevision(input.expectedCatalogRevision);
    this.assertTaskRevision(input.taskId, input.expectedTaskRevision);
    this.assertUniqueName(input.draft.name, input.taskId);
    const transaction: CronTaskUpdateTransaction = {
      kind: 'update',
      operationId,
      generation: this.generation,
      input: cloneCronTaskMutationInput(input) as CronTaskUpdateInput,
    };
    this.activeTargets.set(input.taskId, cloneTransaction(transaction) as CronTaskUpdateTransaction);
    return cloneTransaction(transaction) as CronTaskUpdateTransaction;
  }

  completeUpdate(
    transaction: CronTaskUpdateTransaction,
    timestamp: string,
    reference: Date,
  ): CronTaskMutationResult {
    this.assertCurrentTarget(transaction);
    this.assertCatalogRevision(transaction.input.expectedCatalogRevision);
    const current = this.assertTaskRevision(transaction.input.taskId, transaction.input.expectedTaskRevision);
    this.assertUniqueName(transaction.input.draft.name, current.id);
    const updated: CronTask = {
      ...cloneCronTask(current),
      ...cloneCronTaskDraft(transaction.input.draft),
      revision: current.revision + 1,
      updatedAt: timestamp,
      nextRunAt: projectCronTaskNextRunAt(
        transaction.input.draft.cronExpression,
        current.enabled,
        transaction.input.draft.remainingRuns,
        reference,
      ),
    };
    const next = cloneState(this.state);
    replaceTask(next.tasks, updated);
    this.assertValidState(next);
    this.state = next;
    this.activeTargets.delete(current.id);
    return this.result('update', current.id);
  }

  beginDelete(input: CronTaskDeleteInput, operationId: string): CronTaskDeleteTransaction {
    this.assertInput(input, 'delete');
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    this.assertTargetAvailable(input.taskId);
    this.assertCatalogRevision(input.expectedCatalogRevision);
    this.assertTaskRevision(input.taskId, input.expectedTaskRevision);
    const transaction: CronTaskDeleteTransaction = {
      kind: 'delete',
      operationId,
      generation: this.generation,
      input: cloneCronTaskMutationInput(input) as CronTaskDeleteInput,
    };
    this.activeMembership = cloneTransaction(transaction) as CronTaskDeleteTransaction;
    this.activeTargets.set(input.taskId, cloneTransaction(transaction) as CronTaskDeleteTransaction);
    return cloneTransaction(transaction) as CronTaskDeleteTransaction;
  }

  completeDelete(transaction: CronTaskDeleteTransaction): CronTaskMutationResult {
    this.assertCurrentMembership(transaction);
    this.assertCurrentTarget(transaction);
    this.assertCatalogRevision(transaction.input.expectedCatalogRevision);
    this.assertTaskRevision(transaction.input.taskId, transaction.input.expectedTaskRevision);
    const next = cloneState(this.state);
    next.tasks = next.tasks.filter((task) => task.id !== transaction.input.taskId);
    next.catalogRevision += 1;
    this.assertValidState(next);
    this.state = next;
    this.activeMembership = null;
    this.activeTargets.delete(transaction.input.taskId);
    return this.result('delete', transaction.input.taskId);
  }

  beginEnablement(
    input: CronTaskEnableInput | CronTaskDisableInput,
    operationId: string,
  ): CronTaskEnablementTransaction {
    this.assertInput(input, input.action);
    this.assertOperationId(operationId);
    this.assertTargetAvailable(input.taskId);
    this.assertCatalogRevision(input.expectedCatalogRevision);
    const current = this.assertTaskRevision(input.taskId, input.expectedTaskRevision);
    if (input.action === 'enable') {
      if (current.enabled) throw new AppError('VALIDATION_ERROR', 'Cron task is already enabled');
      if (current.remainingRuns === 0) throw new AppError('VALIDATION_ERROR', 'Exhausted Cron task cannot be enabled');
    } else if (!current.enabled) {
      throw new AppError('VALIDATION_ERROR', 'Cron task is already disabled');
    }
    const transaction: CronTaskEnablementTransaction = {
      kind: input.action,
      operationId,
      generation: this.generation,
      input: cloneCronTaskMutationInput(input) as CronTaskEnableInput | CronTaskDisableInput,
    };
    this.activeTargets.set(input.taskId, cloneTransaction(transaction) as CronTaskEnablementTransaction);
    return cloneTransaction(transaction) as CronTaskEnablementTransaction;
  }

  completeEnablement(
    transaction: CronTaskEnablementTransaction,
    timestamp: string,
    reference: Date,
  ): CronTaskMutationResult {
    this.assertCurrentTarget(transaction);
    this.assertCatalogRevision(transaction.input.expectedCatalogRevision);
    const current = this.assertTaskRevision(transaction.input.taskId, transaction.input.expectedTaskRevision);
    if (transaction.kind === 'enable' && current.remainingRuns === 0) {
      throw new AppError('VALIDATION_ERROR', 'Exhausted Cron task cannot be enabled');
    }
    const enabled = transaction.kind === 'enable';
    if (current.enabled === enabled) throw new AppError('VALIDATION_ERROR', 'Cron task enablement state changed');
    const updated: CronTask = {
      ...cloneCronTask(current),
      revision: current.revision + 1,
      enabled,
      updatedAt: timestamp,
      nextRunAt: projectCronTaskNextRunAt(
        current.cronExpression,
        enabled,
        current.remainingRuns,
        reference,
      ),
    };
    const next = cloneState(this.state);
    replaceTask(next.tasks, updated);
    this.assertValidState(next);
    this.state = next;
    this.activeTargets.delete(current.id);
    return this.result(transaction.kind, current.id);
  }

  rollback(transaction: CronTaskStoreTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (this.activeMembership && sameTransaction(this.activeMembership, transaction)) {
      this.activeMembership = null;
    }
    const targetId = transaction.kind === 'create' ? null : transaction.input.taskId;
    if (targetId) {
      const active = this.activeTargets.get(targetId);
      if (active && sameTransaction(active, transaction)) this.activeTargets.delete(targetId);
    }
  }

  reset(): void {
    this.generation += 1;
    this.activeMembership = null;
    this.activeTargets.clear();
    this.state = this.createFixtureState();
  }

  private createFixtureState(): CronTaskStoreState {
    const fixture = this.fixtureFactory(new Date(this.runtime.now()));
    const error = cronTaskSnapshotValidationError(fixture);
    if (error) throw new Error(error);
    return {
      catalogRevision: fixture.catalogRevision,
      tasks: fixture.tasks.map(cloneCronTask),
    };
  }

  private snapshotForState(state: CronTaskStoreState): CronTaskSnapshot {
    return {
      catalogRevision: state.catalogRevision,
      capabilities: { ...CRON_TASK_CAPABILITIES },
      tasks: state.tasks
        .map(cloneCronTask)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id)),
    };
  }

  private result(action: CronTaskMutationResult['action'], taskId: string): CronTaskMutationResult {
    const result: CronTaskMutationResult = { action, taskId, snapshot: this.read() };
    const error = cronTaskMutationResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneCronTaskMutationResult(result);
  }

  private assertInput(input: CronTaskMutationInput, expectedAction: CronTaskMutationInput['action']): void {
    const error = cronTaskMutationInputValidationError(input);
    if (error || input.action !== expectedAction) {
      throw new AppError('VALIDATION_ERROR', error ?? 'Cron task mutation action is invalid');
    }
  }

  private assertOperationId(operationId: string): void {
    if (!/^[a-z0-9][a-z0-9-]{0,99}$/u.test(operationId)) {
      throw new AppError('VALIDATION_ERROR', 'Cron task operation identity is invalid');
    }
  }

  private assertMembershipAvailable(): void {
    if (this.activeMembership) throw new AppError('VALIDATION_ERROR', 'Cron task catalog is busy');
  }

  private assertTargetAvailable(taskId: string): void {
    if (this.activeTargets.has(taskId)) throw new AppError('VALIDATION_ERROR', 'Cron task target is busy');
  }

  private assertCatalogRevision(expected: number): void {
    if (this.state.catalogRevision !== expected) {
      throw new AppError('VALIDATION_ERROR', 'Cron task catalog revision is stale');
    }
  }

  private assertTaskRevision(taskId: string, expected: number): CronTask {
    const task = this.state.tasks.find((candidate) => candidate.id === taskId);
    if (!task) throw new AppError('NOT_FOUND', 'Cron task was not found');
    if (task.revision !== expected) throw new AppError('VALIDATION_ERROR', 'Cron task revision is stale');
    return cloneCronTask(task);
  }

  private assertUniqueName(name: string, excludedId: string | null): void {
    const normalized = name.toLocaleLowerCase('en-US');
    if (this.state.tasks.some((task) => task.id !== excludedId
      && task.name.toLocaleLowerCase('en-US') === normalized)) {
      throw new AppError('VALIDATION_ERROR', 'Cron task name must be unique');
    }
  }

  private assertCurrentMembership(transaction: CronTaskCreateTransaction | CronTaskDeleteTransaction): void {
    if (transaction.generation !== this.generation
      || !this.activeMembership
      || !sameTransaction(this.activeMembership, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Cron task catalog transaction is stale');
    }
  }

  private assertCurrentTarget(transaction: Exclude<CronTaskStoreTransaction, CronTaskCreateTransaction>): void {
    const active = this.activeTargets.get(transaction.input.taskId);
    if (transaction.generation !== this.generation || !active || !sameTransaction(active, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Cron task target transaction is stale');
    }
  }

  private assertValidState(state: CronTaskStoreState): void {
    const error = cronTaskSnapshotValidationError(this.snapshotForState(state));
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }
}

function cloneState(state: CronTaskStoreState): CronTaskStoreState {
  return { catalogRevision: state.catalogRevision, tasks: state.tasks.map(cloneCronTask) };
}

function replaceTask(tasks: CronTask[], replacement: CronTask): void {
  const index = tasks.findIndex((task) => task.id === replacement.id);
  if (index < 0) throw new AppError('NOT_FOUND', 'Cron task was not found');
  tasks[index] = cloneCronTask(replacement);
}

function cloneTransaction(transaction: CronTaskStoreTransaction): CronTaskStoreTransaction {
  return {
    kind: transaction.kind,
    operationId: transaction.operationId,
    generation: transaction.generation,
    input: cloneCronTaskMutationInput(transaction.input),
  } as CronTaskStoreTransaction;
}

function sameTransaction(left: CronTaskStoreTransaction, right: CronTaskStoreTransaction): boolean {
  return left.kind === right.kind
    && left.operationId === right.operationId
    && left.generation === right.generation;
}
