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
import {
  CRON_RUN_CAPABILITIES,
  cloneCronRun,
  cloneCronRunFilter,
  cloneCronRunHandoff,
  cloneCronRunHandoffInput,
  cloneCronRunHandoffResult,
  cloneCronRunMutationInput,
  cloneCronRunMutationResult,
  cloneCronRunSnapshot,
  cronRunFilterValidationError,
  cronRunHandoffInputValidationError,
  cronRunHandoffResultValidationError,
  cronRunInputValidationError,
  cronRunMutationResultValidationError,
  cronRunSnapshotValidationError,
  projectCronRunOutcome,
  type CronRun,
  type CronRunFilter,
  type CronRunHandoff,
  type CronRunHandoffInput,
  type CronRunHandoffResult,
  type CronRunMutationInput,
  type CronRunMutationResult,
  type CronRunSnapshot,
} from '../domain/cronRun';
import { AppError } from '../shared/types';
import { createCronRunFixture } from './fixtures/cronRunFixtures';
import { createCronTaskFixture } from './fixtures/cronTaskFixtures';
import type { ScenarioRuntimeLike } from './scenarioRuntime';

interface CronTaskStoreState {
  catalogRevision: number;
  tasks: CronTask[];
  historyRevision: number;
  runs: CronRun[];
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

export interface CronRunStoreTransaction extends CronTaskTransactionBase {
  kind: 'run' | 'retry';
  input: CronRunMutationInput;
  runId: string;
  startedAt: string;
  attempt: number;
}

export interface CronRunHandoffTransaction extends CronTaskTransactionBase {
  kind: 'handoff';
  input: CronRunHandoffInput;
  taskId: string;
  prompt: string;
}

type CronTargetTransaction =
  | Exclude<CronTaskStoreTransaction, CronTaskCreateTransaction>
  | CronRunStoreTransaction;

type CronTaskFixtureFactory = (reference: Date) => CronTaskSnapshot;

export class MockCronTaskStore {
  private state: CronTaskStoreState;
  private generation = 0;
  private activeMembership: CronTaskCreateTransaction | CronTaskDeleteTransaction | null = null;
  private readonly activeTargets = new Map<string, CronTargetTransaction>();
  private readonly activeHandoffs = new Map<string, CronRunHandoffTransaction>();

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

  readRuns(filter: CronRunFilter = { taskId: null, status: null }): CronRunSnapshot {
    const error = cronRunFilterValidationError(filter);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneCronRunSnapshot(this.runSnapshotForState(this.state, cloneCronRunFilter(filter)));
  }

  hasActiveMembershipOperation(): boolean {
    return this.activeMembership !== null;
  }

  hasActiveTargetOperation(taskId: string): boolean {
    return this.activeTargets.has(taskId);
  }

  hasActiveHandoff(runId: string): boolean {
    return this.activeHandoffs.has(runId);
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

  beginRun(
    input: CronRunMutationInput,
    operationId: string,
    runId: string,
    startedAt: string,
  ): CronRunStoreTransaction {
    const error = cronRunInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    this.assertOperationId(runId);
    this.assertIsoTimestamp(startedAt, 'Cron run start timestamp');
    this.assertTargetAvailable(input.taskId);
    this.assertCatalogRevision(input.expectedCatalogRevision);
    const current = this.assertTaskRevision(input.taskId, input.expectedTaskRevision);
    this.assertRunnable(current);
    if (input.action === 'retry') {
      const original = this.state.runs.find((run) => run.id === input.originalRunId);
      if (!original || original.taskId !== input.taskId) {
        throw new AppError('NOT_FOUND', 'Cron run was not found');
      }
      if (original.status !== 'failed' || !original.failure?.retryable) {
        throw new AppError('VALIDATION_ERROR', 'Cron run is not retryable');
      }
    }
    const attempt = this.state.runs
      .filter((run) => run.taskId === input.taskId)
      .reduce((highest, run) => Math.max(highest, run.attempt), 0) + 1;
    const transaction: CronRunStoreTransaction = {
      kind: input.action,
      operationId,
      generation: this.generation,
      input: cloneCronRunMutationInput(input),
      runId,
      startedAt,
      attempt,
    };
    this.activeTargets.set(input.taskId, cloneRunTransaction(transaction));
    return cloneRunTransaction(transaction);
  }

  completeRun(
    transaction: CronRunStoreTransaction,
    completedAt: string,
    durationMs: number,
  ): CronRunMutationResult {
    this.assertCurrentTarget(transaction);
    this.assertIsoTimestamp(completedAt, 'Cron run completion timestamp');
    if (!Number.isInteger(durationMs) || durationMs < 0) {
      throw new AppError('VALIDATION_ERROR', 'Cron run duration is invalid');
    }
    this.assertCatalogRevision(transaction.input.expectedCatalogRevision);
    const current = this.assertTaskRevision(
      transaction.input.taskId,
      transaction.input.expectedTaskRevision,
    );
    this.assertRunnable(current);
    const outcome = projectCronRunOutcome(current.action.kind, completedAt, durationMs);
    const run: CronRun = {
      id: transaction.runId,
      taskId: current.id,
      taskRevision: current.revision,
      attempt: transaction.attempt,
      trigger: transaction.input.trigger,
      retryOf: transaction.input.action === 'retry' ? transaction.input.originalRunId : null,
      status: outcome.status,
      startedAt: transaction.startedAt,
      completedAt,
      durationMs,
      logs: outcome.logs,
      result: outcome.result,
      failure: outcome.failure,
      handoff: null,
    };
    const next = cloneState(this.state);
    next.historyRevision += 1;
    next.runs.push(cloneCronRun(run));
    if (current.remainingRuns !== null) {
      const remainingRuns = current.remainingRuns - 1;
      const enabled = remainingRuns > 0 && current.enabled;
      replaceTask(next.tasks, {
        ...cloneCronTask(current),
        revision: current.revision + 1,
        remainingRuns,
        enabled,
        updatedAt: completedAt,
        nextRunAt: projectCronTaskNextRunAt(
          current.cronExpression,
          enabled,
          remainingRuns,
          new Date(completedAt),
        ),
      });
    }
    this.assertValidState(next);
    this.state = next;
    this.activeTargets.delete(current.id);
    return this.runResult(transaction.kind, run.id);
  }

  rollbackRun(transaction: CronRunStoreTransaction): void {
    if (transaction.generation !== this.generation) return;
    const active = this.activeTargets.get(transaction.input.taskId);
    if (active && sameTransaction(active, transaction)) {
      this.activeTargets.delete(transaction.input.taskId);
    }
  }

  beginHandoff(input: CronRunHandoffInput, operationId: string): CronRunHandoffTransaction {
    const error = cronRunHandoffInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    if (this.activeHandoffs.has(input.runId)) throw new AppError('VALIDATION_ERROR', 'Cron run handoff is busy');
    if (input.expectedHistoryRevision !== this.state.historyRevision) {
      throw new AppError('VALIDATION_ERROR', 'Cron run history revision is stale');
    }
    const run = this.state.runs.find((candidate) => candidate.id === input.runId);
    if (!run) throw new AppError('NOT_FOUND', 'Cron run was not found');
    if (run.status !== 'succeeded' || run.result?.kind !== 'prompt' || !run.result.handoffAvailable) {
      throw new AppError('VALIDATION_ERROR', 'Cron run cannot be handed off');
    }
    if (run.handoff) throw new AppError('VALIDATION_ERROR', 'Cron run was already handed off');
    const task = this.state.tasks.find((candidate) => candidate.id === run.taskId);
    if (!task || task.action.kind !== 'prompt') throw new AppError('NOT_FOUND', 'Cron Prompt task was not found');
    const transaction: CronRunHandoffTransaction = {
      kind: 'handoff',
      operationId,
      generation: this.generation,
      input: cloneCronRunHandoffInput(input),
      taskId: task.id,
      prompt: task.action.prompt,
    };
    this.activeHandoffs.set(input.runId, cloneHandoffTransaction(transaction));
    return cloneHandoffTransaction(transaction);
  }

  completeHandoff(
    transaction: CronRunHandoffTransaction,
    handoff: CronRunHandoff,
  ): CronRunHandoffResult {
    this.assertCurrentHandoff(transaction);
    if (transaction.input.expectedHistoryRevision !== this.state.historyRevision) {
      throw new AppError('VALIDATION_ERROR', 'Cron run history revision is stale');
    }
    if (handoff.workspacePath !== transaction.input.workspacePath
      || (transaction.input.conversationId !== null
        && handoff.conversationId !== transaction.input.conversationId)) {
      throw new AppError('VALIDATION_ERROR', 'Cron run handoff scope is invalid');
    }
    const run = this.state.runs.find((candidate) => candidate.id === transaction.input.runId);
    if (!run || run.handoff || run.result?.kind !== 'prompt') {
      throw new AppError('VALIDATION_ERROR', 'Cron run handoff state changed');
    }
    const next = cloneState(this.state);
    const index = next.runs.findIndex((candidate) => candidate.id === run.id);
    next.runs[index] = { ...cloneCronRun(run), handoff: cloneCronRunHandoff(handoff) };
    next.historyRevision += 1;
    this.assertValidState(next);
    this.state = next;
    this.activeHandoffs.delete(run.id);
    const updated = this.state.runs.find((candidate) => candidate.id === run.id)!;
    const result: CronRunHandoffResult = {
      run: cloneCronRun(updated),
      history: this.readRuns(),
      taskSnapshot: this.read(),
      workspacePath: handoff.workspacePath,
      conversationId: handoff.conversationId,
      messageId: handoff.messageId,
    };
    const error = cronRunHandoffResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneCronRunHandoffResult(result);
  }

  rollbackHandoff(transaction: CronRunHandoffTransaction): void {
    if (transaction.generation !== this.generation) return;
    const active = this.activeHandoffs.get(transaction.input.runId);
    if (active && sameTransaction(active, transaction)) this.activeHandoffs.delete(transaction.input.runId);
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
    this.activeHandoffs.clear();
    this.state = this.createFixtureState();
  }

  private createFixtureState(): CronTaskStoreState {
    const fixture = this.fixtureFactory(new Date(this.runtime.now()));
    const error = cronTaskSnapshotValidationError(fixture);
    if (error) throw new Error(error);
    const runFixture = createCronRunFixture();
    const runError = cronRunSnapshotValidationError(runFixture);
    if (runError) throw new Error(runError);
    return {
      catalogRevision: fixture.catalogRevision,
      tasks: fixture.tasks.map(cloneCronTask),
      historyRevision: runFixture.historyRevision,
      runs: runFixture.runs.map(cloneCronRun),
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

  private runSnapshotForState(state: CronTaskStoreState, filter: CronRunFilter): CronRunSnapshot {
    const snapshot: CronRunSnapshot = {
      historyRevision: state.historyRevision,
      capabilities: { ...CRON_RUN_CAPABILITIES },
      filter: cloneCronRunFilter(filter),
      runs: state.runs
        .filter((run) => filter.taskId === null || run.taskId === filter.taskId)
        .filter((run) => filter.status === null || run.status === filter.status)
        .map(cloneCronRun)
        .sort((left, right) => right.completedAt.localeCompare(left.completedAt) || right.id.localeCompare(left.id)),
    };
    const error = cronRunSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return snapshot;
  }

  private result(action: CronTaskMutationResult['action'], taskId: string): CronTaskMutationResult {
    const result: CronTaskMutationResult = { action, taskId, snapshot: this.read() };
    const error = cronTaskMutationResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneCronTaskMutationResult(result);
  }

  private runResult(action: CronRunMutationResult['action'], runId: string): CronRunMutationResult {
    const run = this.state.runs.find((candidate) => candidate.id === runId);
    if (!run) throw new AppError('NOT_FOUND', 'Cron run was not found');
    const result: CronRunMutationResult = {
      action,
      run: cloneCronRun(run),
      taskSnapshot: this.read(),
      history: this.readRuns(),
    };
    const error = cronRunMutationResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneCronRunMutationResult(result);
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

  private assertIsoTimestamp(value: string, label: string): void {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
      throw new AppError('VALIDATION_ERROR', `${label} is invalid`);
    }
  }

  private assertRunnable(task: CronTask): void {
    if (!task.enabled) throw new AppError('VALIDATION_ERROR', 'Cron task is disabled');
    if (task.remainingRuns === 0) throw new AppError('VALIDATION_ERROR', 'Cron task is exhausted');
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

  private assertCurrentTarget(transaction: CronTargetTransaction): void {
    const active = this.activeTargets.get(transaction.input.taskId);
    if (transaction.generation !== this.generation || !active || !sameTransaction(active, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Cron task target transaction is stale');
    }
  }

  private assertCurrentHandoff(transaction: CronRunHandoffTransaction): void {
    const active = this.activeHandoffs.get(transaction.input.runId);
    if (transaction.generation !== this.generation || !active || !sameTransaction(active, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Cron run handoff transaction is stale');
    }
  }

  private assertValidState(state: CronTaskStoreState): void {
    const error = cronTaskSnapshotValidationError(this.snapshotForState(state));
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const runError = cronRunSnapshotValidationError(this.runSnapshotForState(state, { taskId: null, status: null }));
    if (runError) throw new AppError('VALIDATION_ERROR', runError);
  }
}

function cloneState(state: CronTaskStoreState): CronTaskStoreState {
  return {
    catalogRevision: state.catalogRevision,
    tasks: state.tasks.map(cloneCronTask),
    historyRevision: state.historyRevision,
    runs: state.runs.map(cloneCronRun),
  };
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

function sameTransaction(
  left: { kind: string; operationId: string; generation: number },
  right: { kind: string; operationId: string; generation: number },
): boolean {
  return left.kind === right.kind
    && left.operationId === right.operationId
    && left.generation === right.generation;
}

function cloneRunTransaction(transaction: CronRunStoreTransaction): CronRunStoreTransaction {
  return {
    ...transaction,
    input: cloneCronRunMutationInput(transaction.input),
  };
}

function cloneHandoffTransaction(transaction: CronRunHandoffTransaction): CronRunHandoffTransaction {
  return {
    ...transaction,
    input: cloneCronRunHandoffInput(transaction.input),
  };
}
