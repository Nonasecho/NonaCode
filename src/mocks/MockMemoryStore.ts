import type {
  MemoryAcceptInput,
  MemoryAcceptResult,
  MemoryBrowseInput,
  MemoryBrowseItem,
  MemoryBrowsePage,
  MemoryCreateInput,
  MemoryCreateResult,
  MemoryDeleteInput,
  MemoryDeleteResult,
  MemoryDetail,
  MemoryMatchField,
  MemoryMutationResult,
  MemoryReadInput,
  MemoryRelation,
  MemoryRelationDraft,
  MemoryScope,
  MemoryUpdateInput,
  MemoryUpdateResult,
} from '../domain/memory';
import {
  MEMORY_INITIAL_CATALOG_REVISION,
  MEMORY_MATCH_FIELDS,
  MEMORY_MAX_ENTRIES,
  cloneMemoryBrowsePage,
  cloneMemoryCreateInput,
  cloneMemoryDeleteInput,
  cloneMemoryDetail,
  cloneMemoryMutationResult,
  cloneMemorySummary,
  cloneMemoryUpdateInput,
  createMemoryMatch,
  memoryAcceptInputValidationError,
  memoryBrowseInputValidationError,
  memoryBrowsePageValidationError,
  memoryCreateInputValidationError,
  memoryCursorFromOffset,
  memoryCursorOffset,
  memoryDeleteInputValidationError,
  memoryDetailValidationError,
  memoryIsVisibleInWorkspace,
  memoryMatchesFilters,
  memoryMutationResultValidationError,
  memoryReadInputValidationError,
  memoryUpdateInputValidationError,
  resolveMemoryConfidence,
} from '../domain/memory';
import { AppError } from '../shared/types';
import { createMemoryFixtures } from './fixtures/memoryFixtures';
import type {
  MemoryOrganizerApplyInput,
  MemoryOrganizerApplyResult,
  MemoryOrganizerClearMemoryInput,
  MemoryOrganizerClearMemoryResult,
  MemoryOrganizerDecision,
  MemoryOrganizerHistoryClearInput,
  MemoryOrganizerHistoryClearResult,
  MemoryOrganizerHistoryInput,
  MemoryOrganizerHistorySnapshot,
  MemoryOrganizerRunDetail,
  MemoryOrganizerRunInput,
  MemoryOrganizerRunReadInput,
  MemoryOrganizerRunSummary,
  MemoryOrganizerSettings,
  MemoryOrganizerSettingsUpdateInput,
  MemoryOrganizerTargetScope,
  MemoryQuotaReadInput,
  MemoryQuotaRow,
  MemoryQuotaSummary,
} from '../domain/memoryOrganizer';
import {
  MEMORY_ORGANIZER_MAX_HISTORY,
  MEMORY_ORGANIZER_SCOPE_LIMIT,
  calculateMemoryOrganizerNextRun,
  cloneMemoryOrganizerApplyInput,
  cloneMemoryOrganizerApplyResult,
  cloneMemoryOrganizerDecision,
  cloneMemoryOrganizerHistoryClearResult,
  cloneMemoryOrganizerHistorySnapshot,
  cloneMemoryOrganizerRunDetail,
  cloneMemoryOrganizerSettings,
  cloneMemoryOrganizerSettingsUpdateInput,
  cloneMemoryQuotaSummary,
  emptyMemoryOrganizerActionCounts,
  memoryOrganizerApplyInputValidationError,
  memoryOrganizerApplyResultValidationError,
  memoryOrganizerClearMemoryInputValidationError,
  memoryOrganizerClearMemoryResultValidationError,
  memoryOrganizerHistoryClearInputValidationError,
  memoryOrganizerHistoryClearResultValidationError,
  memoryOrganizerHistoryInputValidationError,
  memoryOrganizerHistorySnapshotValidationError,
  memoryOrganizerRunDetailValidationError,
  memoryOrganizerRunInputValidationError,
  memoryOrganizerRunReadInputValidationError,
  memoryOrganizerSettingsUpdateInputValidationError,
  memoryOrganizerSettingsValidationError,
  memoryQuotaLevel,
  memoryQuotaSummaryValidationError,
  projectMemoryOrganizerRunSummary,
} from '../domain/memoryOrganizer';
import {
  createMemoryOrganizerFixtures,
  type MemoryOrganizerArchivedCount,
  type MemoryOrganizerFixtureState,
} from './fixtures/memoryOrganizerFixtures';

export type MemoryFixtureFactory = () => MemoryDetail[];
export type MemoryOrganizerFixtureFactory = () => MemoryOrganizerFixtureState;

interface OrganizerTransactionBase {
  operationId: string;
  generation: number;
}

export interface MemoryOrganizerSettingsTransaction extends OrganizerTransactionBase {
  kind: 'organizer-settings';
  input: MemoryOrganizerSettingsUpdateInput;
}

export interface MemoryOrganizerRunTransaction extends OrganizerTransactionBase {
  kind: 'organizer-run';
  input: MemoryOrganizerRunInput;
  runId: string;
  settings: MemoryOrganizerSettings;
  catalogRevision: number;
  entries: MemoryDetail[];
  quota: MemoryQuotaSummary;
}

export interface MemoryOrganizerApplyTransaction extends OrganizerTransactionBase {
  kind: 'organizer-apply';
  input: MemoryOrganizerApplyInput;
  affectedRevisions: Array<{ memoryId: string; revision: number }>;
  membershipLocked: boolean;
}

export interface MemoryOrganizerHistoryClearTransaction extends OrganizerTransactionBase {
  kind: 'organizer-history-clear';
  input: MemoryOrganizerHistoryClearInput;
}

export interface MemoryOrganizerClearMemoryTransaction extends OrganizerTransactionBase {
  kind: 'organizer-memory-clear';
  input: MemoryOrganizerClearMemoryInput;
  affectedRevisions: Array<{ memoryId: string; revision: number }>;
}

interface MemoryTransactionBase {
  kind: 'create' | 'update' | 'delete' | 'accept';
  operationId: string;
  generation: number;
}

export interface MemoryCreateTransaction extends MemoryTransactionBase {
  kind: 'create';
  input: MemoryCreateInput;
}

export interface MemoryUpdateTransaction extends MemoryTransactionBase {
  kind: 'update';
  input: MemoryUpdateInput;
  affectedRevisions: Array<{ memoryId: string; revision: number }>;
}

export interface MemoryDeleteTransaction extends MemoryTransactionBase {
  kind: 'delete';
  input: MemoryDeleteInput;
  affectedRevisions: Array<{ memoryId: string; revision: number }>;
}

export interface MemoryAcceptTransaction extends MemoryTransactionBase {
  kind: 'accept';
  input: MemoryAcceptInput;
}

export type MemoryStoreTransaction =
  | MemoryCreateTransaction
  | MemoryUpdateTransaction
  | MemoryDeleteTransaction
  | MemoryAcceptTransaction;

type MemoryMembershipTransaction = MemoryCreateTransaction | MemoryDeleteTransaction;
type MemoryTargetTransaction = MemoryUpdateTransaction | MemoryDeleteTransaction | MemoryAcceptTransaction;

interface RelationSourceIdentity {
  id: string | null;
  slug: string;
  scope: MemoryDetail['scope'];
  workspacePath: string | null;
}

export class MockMemoryStore {
  private memories: MemoryDetail[];
  private catalogRevision = MEMORY_INITIAL_CATALOG_REVISION;
  private generation = 0;
  private activeMembership: MemoryMembershipTransaction | null = null;
  private readonly activeTargets = new Map<string, MemoryTargetTransaction>();
  private organizerSettings: MemoryOrganizerSettings;
  private organizerHistoryRevision: number;
  private organizerRuns: MemoryOrganizerRunDetail[];
  private organizerArchivedCounts: MemoryOrganizerArchivedCount[];
  private activeOrganizerSettings: MemoryOrganizerSettingsTransaction | null = null;
  private activeOrganizerRun: MemoryOrganizerRunTransaction | null = null;
  private activeOrganizerApply: MemoryOrganizerApplyTransaction | null = null;
  private activeOrganizerHistoryClear: MemoryOrganizerHistoryClearTransaction | null = null;
  private activeOrganizerMemoryClear: MemoryOrganizerClearMemoryTransaction | null = null;
  private organizerMembershipLock: string | null = null;
  private readonly organizerTargetLocks = new Set<string>();

  constructor(
    private readonly fixtureFactory: MemoryFixtureFactory = createMemoryFixtures,
    private readonly organizerFixtureFactory: MemoryOrganizerFixtureFactory = createMemoryOrganizerFixtures,
  ) {
    this.memories = this.loadFixtures();
    const organizer = this.loadOrganizerFixtures();
    this.organizerSettings = organizer.settings;
    this.organizerHistoryRevision = organizer.historyRevision;
    this.organizerRuns = organizer.runs;
    this.organizerArchivedCounts = organizer.archivedCounts;
  }

  getGeneration(): number {
    return this.generation;
  }

  getCatalogRevision(): number {
    return this.catalogRevision;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Memory state changed during the operation');
    }
  }

  readAll(): MemoryDetail[] {
    return this.memories.map(cloneMemoryDetail);
  }

  readOrganizerSettings(): MemoryOrganizerSettings {
    return cloneMemoryOrganizerSettings(this.organizerSettings);
  }

  readOrganizerQuota(input: MemoryQuotaReadInput, generatedAt: string): MemoryQuotaSummary {
    if (input.workspacePath !== null && !canonicalWorkspacePath(input.workspacePath)) {
      throw new AppError('VALIDATION_ERROR', 'Memory quota workspace is invalid');
    }
    const generatedTime = Date.parse(generatedAt);
    if (Number.isNaN(generatedTime)) {
      throw new AppError('VALIDATION_ERROR', 'Memory quota timestamp is invalid');
    }
    const projectPaths = new Set(
      this.memories
        .filter((memory) => memory.scope === 'project')
        .map((memory) => memory.workspacePath!)
        .filter(Boolean),
    );
    this.organizerArchivedCounts
      .filter((entry) => entry.scope === 'project' && entry.workspacePath)
      .forEach((entry) => projectPaths.add(entry.workspacePath!));
    if (input.workspacePath) projectPaths.add(input.workspacePath);
    const keys = [
      { scope: 'global' as const, workspacePath: null },
      ...[...projectPaths]
        .sort((left, right) => left.localeCompare(right, 'en-US'))
        .map((workspacePath) => ({ scope: 'project' as const, workspacePath })),
    ];
    const rows = keys.map<MemoryQuotaRow>((key) => {
      const memories = this.memories.filter((memory) => (
        memory.type !== 'daily'
        && memory.scope === key.scope
        && memory.workspacePath === key.workspacePath
      ));
      const unreviewed = memories.filter((memory) => memory.reviewStatus === 'unreviewed');
      const oldest = unreviewed.reduce<number | null>((minimum, memory) => {
        const timestamp = Date.parse(memory.updatedAt);
        return minimum === null ? timestamp : Math.min(minimum, timestamp);
      }, null);
      const headroom = MEMORY_ORGANIZER_SCOPE_LIMIT - memories.length;
      return {
        ...key,
        used: memories.length,
        limit: MEMORY_ORGANIZER_SCOPE_LIMIT,
        headroom,
        unreviewedCount: unreviewed.length,
        archivedCount: this.organizerArchivedCounts.find((entry) => (
          entry.scope === key.scope && entry.workspacePath === key.workspacePath
        ))?.count ?? 0,
        oldestUnreviewedAgeDays: oldest === null
          ? null
          : Math.max(0, Math.floor((generatedTime - oldest) / 86_400_000)),
        level: memoryQuotaLevel(headroom),
      };
    });
    const tightest = rows.reduce<MemoryQuotaRow | null>((current, row) => (
      current === null
        || row.headroom < current.headroom
        || (row.headroom === current.headroom
          && quotaKey(row).localeCompare(quotaKey(current), 'en-US') < 0)
        ? row
        : current
    ), null);
    const summary: MemoryQuotaSummary = {
      catalogRevision: this.catalogRevision,
      generatedAt: new Date(generatedTime).toISOString(),
      rows,
      tightestScope: tightest ? { scope: tightest.scope, workspacePath: tightest.workspacePath } : null,
      level: tightest?.level ?? 'normal',
    };
    const error = memoryQuotaSummaryValidationError(summary);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneMemoryQuotaSummary(summary);
  }

  listOrganizerHistory(input: MemoryOrganizerHistoryInput): MemoryOrganizerHistorySnapshot {
    const inputError = memoryOrganizerHistoryInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const runs = this.organizerRuns
      .filter((run) => input.statusFilter === 'all' || run.status === input.statusFilter)
      .sort(compareOrganizerRuns)
      .map(projectMemoryOrganizerRunSummary);
    const snapshot: MemoryOrganizerHistorySnapshot = {
      revision: this.organizerHistoryRevision,
      statusFilter: input.statusFilter,
      runs,
    };
    const error = memoryOrganizerHistorySnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneMemoryOrganizerHistorySnapshot(snapshot);
  }

  readOrganizerRun(input: MemoryOrganizerRunReadInput): MemoryOrganizerRunDetail {
    const inputError = memoryOrganizerRunReadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const run = this.organizerRuns.find((candidate) => candidate.id === input.runId);
    if (!run) throw new AppError('NOT_FOUND', 'Memory Organizer run was not found');
    return cloneMemoryOrganizerRunDetail(run);
  }

  beginOrganizerSettingsUpdate(
    input: MemoryOrganizerSettingsUpdateInput,
    operationId: string,
  ): MemoryOrganizerSettingsTransaction {
    const inputError = memoryOrganizerSettingsUpdateInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertOperationId(operationId);
    this.assertOrganizerSettingsAvailable();
    this.assertNoOrganizerWriteConflict();
    if (input.expectedRevision !== this.organizerSettings.revision) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer settings revision is stale');
    }
    const transaction: MemoryOrganizerSettingsTransaction = {
      kind: 'organizer-settings',
      operationId,
      generation: this.generation,
      input: cloneMemoryOrganizerSettingsUpdateInput(input),
    };
    this.activeOrganizerSettings = cloneOrganizerSettingsTransaction(transaction);
    return cloneOrganizerSettingsTransaction(transaction);
  }

  completeOrganizerSettingsUpdate(
    transaction: MemoryOrganizerSettingsTransaction,
    timestamp: string,
  ): MemoryOrganizerSettings {
    this.assertCurrentOrganizerSettings(transaction);
    if (transaction.input.expectedRevision !== this.organizerSettings.revision) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer settings revision is stale');
    }
    let nextRunAt: string | null;
    try {
      nextRunAt = calculateMemoryOrganizerNextRun(transaction.input.draft, timestamp);
    } catch (cause) {
      throw new AppError('VALIDATION_ERROR', String(cause));
    }
    const next: MemoryOrganizerSettings = {
      ...cloneMemoryOrganizerSettingsUpdateInput(transaction.input).draft,
      revision: this.organizerSettings.revision + 1,
      nextRunAt,
    };
    const error = memoryOrganizerSettingsValidationError(next);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.organizerSettings = next;
    this.activeOrganizerSettings = null;
    return cloneMemoryOrganizerSettings(next);
  }

  rollbackOrganizerSettingsUpdate(transaction: MemoryOrganizerSettingsTransaction): void {
    if (organizerTransactionsMatch(this.activeOrganizerSettings, transaction)) {
      this.activeOrganizerSettings = null;
    }
  }

  beginOrganizerRun(
    input: MemoryOrganizerRunInput,
    operationId: string,
    runId: string,
    startedAt: string,
  ): MemoryOrganizerRunTransaction {
    const inputError = memoryOrganizerRunInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertOperationId(operationId);
    this.assertOperationId(runId);
    this.assertNoOrganizerWriteConflict();
    if (this.activeOrganizerRun) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory Organizer run is active');
    }
    if (input.expectedSettingsRevision !== this.organizerSettings.revision) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer settings revision is stale');
    }
    if (!this.organizerSettings.model) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer requires an available Model');
    }
    if (this.organizerSettings.targetScope === 'current-project' && !input.workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Current-project organization requires an active workspace');
    }
    if (this.organizerRuns.some((run) => run.id === runId)) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer run ID already exists');
    }
    const startedTime = Date.parse(startedAt);
    if (Number.isNaN(startedTime)) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer start timestamp is invalid');
    }
    const settings = cloneMemoryOrganizerSettings(this.organizerSettings);
    const quota = this.readOrganizerQuota({ workspacePath: input.workspacePath }, startedAt);
    const transaction: MemoryOrganizerRunTransaction = {
      kind: 'organizer-run',
      operationId,
      generation: this.generation,
      input: { ...input },
      runId,
      settings,
      catalogRevision: this.catalogRevision,
      entries: this.memories.map(cloneMemoryDetail),
      quota,
    };
    const running = createRunningOrganizerRun(transaction, new Date(startedTime).toISOString());
    this.organizerRuns = boundedOrganizerHistory([running, ...this.organizerRuns]);
    this.organizerHistoryRevision += 1;
    this.activeOrganizerRun = cloneOrganizerRunTransaction(transaction);
    return cloneOrganizerRunTransaction(transaction);
  }

  completeOrganizerRun(
    transaction: MemoryOrganizerRunTransaction,
    completedAt: string,
  ): MemoryOrganizerRunDetail {
    this.assertCurrentOrganizerRun(transaction);
    const current = this.organizerRuns.find((run) => run.id === transaction.runId);
    if (!current || current.status !== 'running') {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer run is no longer active');
    }
    const completed = createCompletedOrganizerRun(transaction, current, completedAt);
    this.organizerRuns = this.organizerRuns.map((run) => (
      run.id === completed.id ? completed : cloneMemoryOrganizerRunDetail(run)
    ));
    this.organizerHistoryRevision += 1;
    this.activeOrganizerRun = null;
    return cloneMemoryOrganizerRunDetail(completed);
  }

  failOrganizerRun(
    transaction: MemoryOrganizerRunTransaction,
    completedAt: string,
    cause: unknown,
  ): MemoryOrganizerRunDetail | null {
    if (!organizerTransactionsMatch(this.activeOrganizerRun, transaction)
      || transaction.generation !== this.generation) return null;
    const current = this.organizerRuns.find((run) => run.id === transaction.runId);
    if (!current || current.status !== 'running') {
      this.activeOrganizerRun = null;
      return null;
    }
    const timestamp = normalizedOrganizerTimestamp(completedAt, current.startedAt);
    const failureMessage = String(cause).trim().slice(0, 1_000) || 'Memory Organizer run failed';
    const failed: MemoryOrganizerRunDetail = {
      ...cloneMemoryOrganizerRunDetail(current),
      revision: current.revision + 1,
      status: 'failed',
      phase: 'failed',
      completedAt: timestamp,
      failureMessage,
    };
    const error = memoryOrganizerRunDetailValidationError(failed);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.organizerRuns = this.organizerRuns.map((run) => (
      run.id === failed.id ? failed : cloneMemoryOrganizerRunDetail(run)
    ));
    this.organizerHistoryRevision += 1;
    this.activeOrganizerRun = null;
    return cloneMemoryOrganizerRunDetail(failed);
  }

  beginOrganizerApply(
    input: MemoryOrganizerApplyInput,
    operationId: string,
  ): MemoryOrganizerApplyTransaction {
    const inputError = memoryOrganizerApplyInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertOperationId(operationId);
    this.assertOrganizerApplyAvailable();
    this.assertNoOrganizerWriteConflict();
    this.assertOrganizerHistoryClearAvailable();
    const { run, decisions } = this.currentApplySelection(input);
    const affectedRevisions = collectOrganizerAffectedRevisions(decisions);
    this.assertAffectedRevisions(affectedRevisions);
    affectedRevisions.forEach((entry) => {
      const memory = this.memories.find((candidate) => candidate.id === entry.memoryId)!;
      if (!memoryMatchesOrganizerScope(memory, run.targetScope, run.workspacePath)) {
        throw new AppError('VALIDATION_ERROR', `Memory Organizer decision crosses its run scope: ${memory.slug}`);
      }
    });
    const membershipLocked = decisions.some((decision) => (
      decision.action === 'merge-into' || decision.action === 'delete'
    ));
    if (membershipLocked) this.assertMembershipAvailable();
    this.assertTargetsAvailable(affectedRevisions.map((entry) => entry.memoryId));
    const transaction: MemoryOrganizerApplyTransaction = {
      kind: 'organizer-apply',
      operationId,
      generation: this.generation,
      input: cloneMemoryOrganizerApplyInput(input),
      affectedRevisions,
      membershipLocked,
    };
    this.activeOrganizerApply = cloneOrganizerApplyTransaction(transaction);
    if (membershipLocked) this.organizerMembershipLock = operationId;
    affectedRevisions.forEach((entry) => this.organizerTargetLocks.add(entry.memoryId));
    return cloneOrganizerApplyTransaction(transaction);
  }

  completeOrganizerApply(
    transaction: MemoryOrganizerApplyTransaction,
    timestamp: string,
  ): MemoryOrganizerApplyResult {
    this.assertCurrentOrganizerApply(transaction);
    const { run, decisions } = this.currentApplySelection(transaction.input);
    this.assertAffectedRevisions(transaction.affectedRevisions);
    const committedAt = normalizedOrganizerTimestamp(timestamp, latestMemoryTimestamp(this.memories));
    const applied = applyOrganizerDecisions(this.memories, decisions, committedAt);
    this.assertValidState(applied.memories);
    const membershipChanged = applied.deletedMemoryIds.length > 0;
    const nextCatalogRevision = this.catalogRevision + (membershipChanged ? 1 : 0);
    const appliedIds = new Set(decisions.map((decision) => decision.id));
    const nextDecisions = run.decisions.map((decision): MemoryOrganizerDecision => {
      if (appliedIds.has(decision.id)) return { ...cloneOrganizerDecision(decision), applyState: 'applied' };
      if (decision.applyState !== 'pending') return cloneOrganizerDecision(decision);
      return organizerDecisionStillCurrent(decision, applied.memories)
        ? cloneOrganizerDecision(decision)
        : { ...cloneOrganizerDecision(decision), applyState: 'invalidated' };
    });
    const nextRun = rebuildOrganizerRun({
      ...cloneMemoryOrganizerRunDetail(run),
      revision: run.revision + 1,
      catalogRevision: nextCatalogRevision,
      decisions: nextDecisions,
    });
    const result: MemoryOrganizerApplyResult = {
      run: nextRun,
      catalogRevision: nextCatalogRevision,
      appliedDecisionIds: decisions.map((decision) => decision.id),
      updatedMemoryIds: applied.updatedMemoryIds,
      deletedMemoryIds: applied.deletedMemoryIds,
    };
    const resultError = memoryOrganizerApplyResultValidationError(result);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.memories = applied.memories;
    this.catalogRevision = nextCatalogRevision;
    this.organizerRuns = this.organizerRuns.map((candidate) => (
      candidate.id === nextRun.id ? nextRun : cloneMemoryOrganizerRunDetail(candidate)
    ));
    this.organizerHistoryRevision += 1;
    this.releaseOrganizerApply(transaction);
    return cloneMemoryOrganizerApplyResult(result);
  }

  rollbackOrganizerApply(transaction: MemoryOrganizerApplyTransaction): void {
    if (organizerTransactionsMatch(this.activeOrganizerApply, transaction)) {
      this.releaseOrganizerApply(transaction);
    }
  }

  beginOrganizerHistoryClear(
    input: MemoryOrganizerHistoryClearInput,
    operationId: string,
  ): MemoryOrganizerHistoryClearTransaction {
    const inputError = memoryOrganizerHistoryClearInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertOperationId(operationId);
    if (this.activeOrganizerHistoryClear) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory Organizer history clear is active');
    }
    if (this.activeOrganizerApply || this.activeOrganizerMemoryClear) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory Organizer operation is active');
    }
    if (input.expectedHistoryRevision !== this.organizerHistoryRevision) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer history revision is stale');
    }
    const transaction: MemoryOrganizerHistoryClearTransaction = {
      kind: 'organizer-history-clear',
      operationId,
      generation: this.generation,
      input: { ...input },
    };
    this.activeOrganizerHistoryClear = { ...transaction, input: { ...input } };
    return { ...transaction, input: { ...input } };
  }

  completeOrganizerHistoryClear(
    transaction: MemoryOrganizerHistoryClearTransaction,
  ): MemoryOrganizerHistoryClearResult {
    this.assertCurrentOrganizerHistoryClear(transaction);
    if (transaction.input.expectedHistoryRevision !== this.organizerHistoryRevision) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer history revision is stale');
    }
    const removedRunIds = this.organizerRuns
      .filter((run) => run.status !== 'running')
      .map((run) => run.id);
    this.organizerRuns = this.organizerRuns
      .filter((run) => run.status === 'running')
      .map(cloneMemoryOrganizerRunDetail);
    this.organizerHistoryRevision += 1;
    this.activeOrganizerHistoryClear = null;
    const result: MemoryOrganizerHistoryClearResult = {
      historyRevision: this.organizerHistoryRevision,
      removedRunIds,
      retainedActiveCount: this.organizerRuns.length,
    };
    const error = memoryOrganizerHistoryClearResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneMemoryOrganizerHistoryClearResult(result);
  }

  rollbackOrganizerHistoryClear(transaction: MemoryOrganizerHistoryClearTransaction): void {
    if (organizerTransactionsMatch(this.activeOrganizerHistoryClear, transaction)) {
      this.activeOrganizerHistoryClear = null;
    }
  }

  beginOrganizerMemoryClear(
    input: MemoryOrganizerClearMemoryInput,
    operationId: string,
  ): MemoryOrganizerClearMemoryTransaction {
    const inputError = memoryOrganizerClearMemoryInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertOperationId(operationId);
    this.assertOrganizerMemoryClearAvailable();
    this.assertNoOrganizerWriteConflict();
    this.assertOrganizerHistoryClearAvailable();
    this.assertMembershipAvailable();
    if (input.expectedCatalogRevision !== this.catalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog revision is stale');
    }
    const affectedRevisions = this.memories.map((memory) => ({
      memoryId: memory.id,
      revision: memory.revision,
    }));
    this.assertTargetsAvailable(affectedRevisions.map((entry) => entry.memoryId));
    const transaction: MemoryOrganizerClearMemoryTransaction = {
      kind: 'organizer-memory-clear',
      operationId,
      generation: this.generation,
      input: { ...input },
      affectedRevisions,
    };
    this.activeOrganizerMemoryClear = cloneOrganizerClearMemoryTransaction(transaction);
    this.organizerMembershipLock = operationId;
    affectedRevisions.forEach((entry) => this.organizerTargetLocks.add(entry.memoryId));
    return cloneOrganizerClearMemoryTransaction(transaction);
  }

  completeOrganizerMemoryClear(
    transaction: MemoryOrganizerClearMemoryTransaction,
  ): MemoryOrganizerClearMemoryResult {
    this.assertCurrentOrganizerMemoryClear(transaction);
    if (transaction.input.expectedCatalogRevision !== this.catalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog revision is stale');
    }
    this.assertAffectedRevisions(transaction.affectedRevisions);
    const deletedCount = this.memories.length;
    const nextCatalogRevision = this.catalogRevision + 1;
    let invalidatedDecisionCount = 0;
    const nextRuns = this.organizerRuns.map((run) => {
      const decisions = run.decisions.map((decision): MemoryOrganizerDecision => {
        if (decision.applyState !== 'pending') return cloneOrganizerDecision(decision);
        invalidatedDecisionCount += 1;
        return { ...cloneOrganizerDecision(decision), applyState: 'invalidated' };
      });
      return decisions.some((decision, index) => decision.applyState !== run.decisions[index].applyState)
        ? rebuildOrganizerRun({
          ...cloneMemoryOrganizerRunDetail(run),
          revision: run.revision + 1,
          catalogRevision: nextCatalogRevision,
          decisions,
        })
        : cloneMemoryOrganizerRunDetail(run);
    });
    const result: MemoryOrganizerClearMemoryResult = {
      catalogRevision: nextCatalogRevision,
      deletedCount,
      invalidatedDecisionCount,
    };
    const error = memoryOrganizerClearMemoryResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.memories = [];
    this.catalogRevision = nextCatalogRevision;
    this.organizerRuns = nextRuns;
    if (invalidatedDecisionCount > 0) this.organizerHistoryRevision += 1;
    this.releaseOrganizerMemoryClear(transaction);
    return { ...result };
  }

  rollbackOrganizerMemoryClear(transaction: MemoryOrganizerClearMemoryTransaction): void {
    if (organizerTransactionsMatch(this.activeOrganizerMemoryClear, transaction)) {
      this.releaseOrganizerMemoryClear(transaction);
    }
  }

  browse(input: MemoryBrowseInput): MemoryBrowsePage {
    const inputError = memoryBrowseInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const matches = this.memories
      .filter((memory) => memoryIsVisibleInWorkspace(memory, input.workspacePath))
      .filter((memory) => memoryMatchesFilters(memory, input.scopeFilter, input.typeFilter))
      .map((memory) => ({ memory, match: createMemoryMatch(memory, input.query) }))
      .filter((item) => !input.query || item.match !== null)
      .sort((left, right) => compareBrowseCandidates(left, right, Boolean(input.query)));
    const offset = memoryCursorOffset(input.cursor, this.catalogRevision);
    if (offset > matches.length) {
      throw new AppError('VALIDATION_ERROR', 'Memory cursor exceeds the filtered result count');
    }
    const pageItems = matches.slice(offset, offset + input.limit).map<MemoryBrowseItem>((item) => ({
      memory: cloneMemorySummary(item.memory),
      match: item.match ? { ...item.match } : null,
    }));
    const nextOffset = offset + pageItems.length;
    const page: MemoryBrowsePage = {
      catalogRevision: this.catalogRevision,
      workspacePath: input.workspacePath,
      normalizedQuery: input.query,
      scopeFilter: input.scopeFilter,
      typeFilter: input.typeFilter,
      items: pageItems,
      total: matches.length,
      nextCursor: memoryCursorFromOffset(nextOffset, matches.length, this.catalogRevision),
    };
    const pageError = memoryBrowsePageValidationError(page);
    if (pageError) throw new AppError('VALIDATION_ERROR', pageError);
    return cloneMemoryBrowsePage(page);
  }

  read(input: MemoryReadInput): MemoryDetail {
    const inputError = memoryReadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    return cloneMemoryDetail(this.currentVisibleMemory(input.workspacePath, input.memoryId));
  }

  beginCreate(input: MemoryCreateInput, operationId: string): MemoryCreateTransaction {
    const error = memoryCreateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    this.assertCatalogRevision(input.expectedCatalogRevision);
    if (this.memories.length >= MEMORY_MAX_ENTRIES) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog is full');
    }
    if (this.memories.some((memory) => memory.slug === input.draft.slug)) {
      throw new AppError('VALIDATION_ERROR', `Memory slug already exists: ${input.draft.slug}`);
    }
    this.materializeRelations(input.draft.relations, {
      id: null,
      slug: input.draft.slug,
      scope: input.draft.scope,
      workspacePath: input.draft.scope === 'project' ? input.workspacePath : null,
    }, null);
    const transaction: MemoryCreateTransaction = {
      kind: 'create',
      operationId,
      generation: this.generation,
      input: cloneMemoryCreateInput(input),
    };
    this.activeMembership = cloneTransaction(transaction) as MemoryCreateTransaction;
    return cloneTransaction(transaction) as MemoryCreateTransaction;
  }

  completeCreate(
    transaction: MemoryCreateTransaction,
    memoryId: string,
    timestamp: string,
  ): MemoryCreateResult {
    this.assertCurrentMembership(transaction);
    const input = transaction.input;
    this.assertCatalogRevision(input.expectedCatalogRevision);
    if (this.memories.length >= MEMORY_MAX_ENTRIES) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog is full');
    }
    if (this.memories.some((memory) => memory.id === memoryId)) {
      throw new AppError('VALIDATION_ERROR', `Memory ID already exists: ${memoryId}`);
    }
    if (this.memories.some((memory) => memory.slug === input.draft.slug)) {
      throw new AppError('VALIDATION_ERROR', `Memory slug already exists: ${input.draft.slug}`);
    }
    const committedAt = this.nextMutationTimestamp(timestamp);
    const confidence = resolveMemoryConfidence(input.draft.confidence, input.draft.sourceQuote);
    const relations = this.materializeRelations(input.draft.relations, {
      id: memoryId,
      slug: input.draft.slug,
      scope: input.draft.scope,
      workspacePath: input.draft.scope === 'project' ? input.workspacePath : null,
    }, null);
    const memory: MemoryDetail = {
      id: memoryId,
      revision: 1,
      slug: input.draft.slug,
      scope: input.draft.scope,
      workspacePath: input.draft.scope === 'project' ? input.workspacePath : null,
      type: input.draft.type,
      description: input.draft.description,
      confidence: confidence.confidence,
      confidenceAutoDowngraded: confidence.confidenceAutoDowngraded,
      reviewStatus: 'reviewed',
      sourceQuote: input.draft.sourceQuote,
      createdAt: committedAt,
      updatedAt: committedAt,
      relationCounts: relationCounts(relations),
      body: input.draft.body,
      reasoning: input.draft.reasoning,
      aliases: [...input.draft.aliases],
      relations,
    };
    const next = [...this.memories.map(cloneMemoryDetail), memory];
    this.assertValidState(next);
    this.memories = next;
    this.catalogRevision += 1;
    this.releaseTransaction(transaction);
    return this.validatedResult({
      action: 'create',
      catalogRevision: this.catalogRevision,
      memory,
    }) as MemoryCreateResult;
  }

  beginUpdate(input: MemoryUpdateInput, operationId: string): MemoryUpdateTransaction {
    const error = memoryUpdateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    const current = this.currentVisibleMemory(input.workspacePath, input.memoryId);
    this.assertMemoryRevision(current, input.expectedMemoryRevision);
    this.materializeRelations(input.draft.relations, current, current);
    const affected = [current];
    if (current.description !== input.draft.description) {
      affected.push(...this.inboundSources(current.id));
    }
    this.assertTargetsAvailable(affected.map((memory) => memory.id));
    const transaction: MemoryUpdateTransaction = {
      kind: 'update',
      operationId,
      generation: this.generation,
      input: cloneMemoryUpdateInput(input),
      affectedRevisions: affected.map((memory) => ({ memoryId: memory.id, revision: memory.revision })),
    };
    this.lockTargets(transaction, transaction.affectedRevisions.map((entry) => entry.memoryId));
    return cloneTransaction(transaction) as MemoryUpdateTransaction;
  }

  completeUpdate(transaction: MemoryUpdateTransaction, timestamp: string): MemoryUpdateResult {
    this.assertCurrentTargets(transaction, transaction.affectedRevisions.map((entry) => entry.memoryId));
    this.assertAffectedRevisions(transaction.affectedRevisions);
    const current = this.currentVisibleMemory(
      transaction.input.workspacePath,
      transaction.input.memoryId,
    );
    this.assertMemoryRevision(current, transaction.input.expectedMemoryRevision);
    const relations = this.materializeRelations(transaction.input.draft.relations, current, current);
    const committedAt = this.nextMutationTimestamp(timestamp);
    const confidence = resolveMemoryConfidence(
      transaction.input.draft.confidence,
      transaction.input.draft.sourceQuote,
    );
    const affectedSourceIds = new Set(
      transaction.affectedRevisions
        .map((entry) => entry.memoryId)
        .filter((memoryId) => memoryId !== current.id),
    );
    const next = this.memories.map((memory): MemoryDetail => {
      if (memory.id === current.id) {
        return {
          ...cloneMemoryDetail(memory),
          revision: memory.revision + 1,
          description: transaction.input.draft.description,
          confidence: confidence.confidence,
          confidenceAutoDowngraded: confidence.confidenceAutoDowngraded,
          sourceQuote: transaction.input.draft.sourceQuote,
          updatedAt: committedAt,
          relationCounts: relationCounts(relations),
          body: transaction.input.draft.body,
          reasoning: transaction.input.draft.reasoning,
          aliases: [...transaction.input.draft.aliases],
          relations,
        };
      }
      if (!affectedSourceIds.has(memory.id)) return cloneMemoryDetail(memory);
      return {
        ...cloneMemoryDetail(memory),
        revision: memory.revision + 1,
        updatedAt: committedAt,
        relations: memory.relations.map((relation) => relation.targetId === current.id
          ? { ...relation, targetDescription: transaction.input.draft.description }
          : { ...relation }),
      };
    });
    this.assertValidState(next);
    this.memories = next;
    this.releaseTransaction(transaction);
    const updated = this.memories.find((memory) => memory.id === current.id)!;
    return this.validatedResult({
      action: 'update',
      catalogRevision: this.catalogRevision,
      memory: updated,
    }) as MemoryUpdateResult;
  }

  beginDelete(input: MemoryDeleteInput, operationId: string): MemoryDeleteTransaction {
    const error = memoryDeleteInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    this.assertCatalogRevision(input.expectedCatalogRevision);
    const current = this.currentVisibleMemory(input.workspacePath, input.memoryId);
    this.assertMemoryRevision(current, input.expectedMemoryRevision);
    const affected = [current, ...this.inboundSources(current.id)];
    this.assertTargetsAvailable(affected.map((memory) => memory.id));
    const transaction: MemoryDeleteTransaction = {
      kind: 'delete',
      operationId,
      generation: this.generation,
      input: cloneMemoryDeleteInput(input),
      affectedRevisions: affected.map((memory) => ({ memoryId: memory.id, revision: memory.revision })),
    };
    const active = cloneTransaction(transaction) as MemoryDeleteTransaction;
    this.activeMembership = active;
    this.lockTargets(active, active.affectedRevisions.map((entry) => entry.memoryId));
    return cloneTransaction(transaction) as MemoryDeleteTransaction;
  }

  completeDelete(transaction: MemoryDeleteTransaction, timestamp: string): MemoryDeleteResult {
    this.assertCurrentMembership(transaction);
    this.assertCurrentTargets(transaction, transaction.affectedRevisions.map((entry) => entry.memoryId));
    this.assertCatalogRevision(transaction.input.expectedCatalogRevision);
    this.assertAffectedRevisions(transaction.affectedRevisions);
    const current = this.currentVisibleMemory(
      transaction.input.workspacePath,
      transaction.input.memoryId,
    );
    this.assertMemoryRevision(current, transaction.input.expectedMemoryRevision);
    const committedAt = this.nextMutationTimestamp(timestamp);
    const affectedSourceIds = new Set(
      transaction.affectedRevisions
        .map((entry) => entry.memoryId)
        .filter((memoryId) => memoryId !== current.id),
    );
    const next = this.memories
      .filter((memory) => memory.id !== current.id)
      .map((memory): MemoryDetail => {
        if (!affectedSourceIds.has(memory.id)) return cloneMemoryDetail(memory);
        return {
          ...cloneMemoryDetail(memory),
          revision: memory.revision + 1,
          updatedAt: committedAt,
          relations: memory.relations.map((relation) => relation.targetId === current.id
            ? { ...relation, targetId: null, availability: 'missing' }
            : { ...relation }),
        };
      });
    this.assertValidState(next);
    this.memories = next;
    this.catalogRevision += 1;
    this.releaseTransaction(transaction);
    return this.validatedResult({
      action: 'delete',
      catalogRevision: this.catalogRevision,
      deletedMemoryId: current.id,
    }) as MemoryDeleteResult;
  }

  beginAccept(input: MemoryAcceptInput, operationId: string): MemoryAcceptTransaction {
    const error = memoryAcceptInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    const current = this.currentVisibleMemory(input.workspacePath, input.memoryId);
    this.assertMemoryRevision(current, input.expectedMemoryRevision);
    if (current.type === 'daily' || current.reviewStatus !== 'unreviewed') {
      throw new AppError('VALIDATION_ERROR', 'Only unreviewed ordinary Memory can be accepted');
    }
    this.assertTargetsAvailable([current.id]);
    const transaction: MemoryAcceptTransaction = {
      kind: 'accept',
      operationId,
      generation: this.generation,
      input: { ...input },
    };
    this.lockTargets(transaction, [current.id]);
    return cloneTransaction(transaction) as MemoryAcceptTransaction;
  }

  completeAccept(transaction: MemoryAcceptTransaction, timestamp: string): MemoryAcceptResult {
    this.assertCurrentTargets(transaction, [transaction.input.memoryId]);
    const current = this.currentVisibleMemory(
      transaction.input.workspacePath,
      transaction.input.memoryId,
    );
    this.assertMemoryRevision(current, transaction.input.expectedMemoryRevision);
    if (current.type === 'daily' || current.reviewStatus !== 'unreviewed') {
      throw new AppError('VALIDATION_ERROR', 'Only unreviewed ordinary Memory can be accepted');
    }
    const committedAt = this.nextMutationTimestamp(timestamp);
    const accepted: MemoryDetail = {
      ...cloneMemoryDetail(current),
      revision: current.revision + 1,
      reviewStatus: 'reviewed',
      updatedAt: committedAt,
    };
    const next = this.memories.map((memory) => memory.id === current.id
      ? accepted
      : cloneMemoryDetail(memory));
    this.assertValidState(next);
    this.memories = next;
    this.releaseTransaction(transaction);
    return this.validatedResult({
      action: 'accept',
      catalogRevision: this.catalogRevision,
      memory: accepted,
    }) as MemoryAcceptResult;
  }

  rollback(transaction: MemoryStoreTransaction): void {
    if (transaction.generation !== this.generation) return;
    this.releaseTransaction(transaction);
  }

  reset(): void {
    this.generation += 1;
    this.catalogRevision = MEMORY_INITIAL_CATALOG_REVISION;
    this.activeMembership = null;
    this.activeTargets.clear();
    this.activeOrganizerSettings = null;
    this.activeOrganizerRun = null;
    this.activeOrganizerApply = null;
    this.activeOrganizerHistoryClear = null;
    this.activeOrganizerMemoryClear = null;
    this.organizerMembershipLock = null;
    this.organizerTargetLocks.clear();
    this.memories = this.loadFixtures();
    const organizer = this.loadOrganizerFixtures();
    this.organizerSettings = organizer.settings;
    this.organizerHistoryRevision = organizer.historyRevision;
    this.organizerRuns = organizer.runs;
    this.organizerArchivedCounts = organizer.archivedCounts;
  }

  private loadFixtures(): MemoryDetail[] {
    const fixtures = this.fixtureFactory();
    const error = memoryStateValidationError(fixtures);
    if (error) throw new Error(error);
    return fixtures.map(cloneMemoryDetail);
  }

  private loadOrganizerFixtures(): MemoryOrganizerFixtureState {
    const fixture = this.organizerFixtureFactory();
    const settingsError = memoryOrganizerSettingsValidationError(fixture.settings);
    if (settingsError) throw new Error(settingsError);
    if (!Number.isInteger(fixture.historyRevision) || fixture.historyRevision < 1) {
      throw new Error('Memory Organizer fixture history revision must be positive');
    }
    if (!Array.isArray(fixture.runs) || fixture.runs.length > MEMORY_ORGANIZER_MAX_HISTORY) {
      throw new Error('Memory Organizer fixture history must be bounded');
    }
    for (const run of fixture.runs) {
      const error = memoryOrganizerRunDetailValidationError(run);
      if (error) throw new Error(error);
    }
    for (const archived of fixture.archivedCounts) {
      if ((archived.scope === 'global' && archived.workspacePath !== null)
        || (archived.scope === 'project' && !canonicalWorkspacePath(archived.workspacePath))
        || !Number.isInteger(archived.count)
        || archived.count < 0) {
        throw new Error('Memory Organizer archived-count fixture is invalid');
      }
    }
    return {
      settings: cloneMemoryOrganizerSettings(fixture.settings),
      historyRevision: fixture.historyRevision,
      runs: fixture.runs.map(cloneMemoryOrganizerRunDetail),
      archivedCounts: fixture.archivedCounts.map((entry) => ({ ...entry })),
    };
  }

  private assertValidState(memories: MemoryDetail[]): void {
    const error = memoryStateValidationError(memories);
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }

  private currentVisibleMemory(workspacePath: string, memoryId: string): MemoryDetail {
    const memory = this.memories.find((candidate) => (
      candidate.id === memoryId && memoryIsVisibleInWorkspace(candidate, workspacePath)
    ));
    if (!memory) throw new AppError('NOT_FOUND', 'Memory entry was not found in the active workspace');
    return memory;
  }

  private inboundSources(targetId: string): MemoryDetail[] {
    return this.memories.filter((memory) => memory.id !== targetId && memory.relations.some((relation) => (
      relation.availability === 'available' && relation.targetId === targetId
    )));
  }

  private materializeRelations(
    drafts: MemoryRelationDraft[],
    source: RelationSourceIdentity,
    existing: MemoryDetail | null,
  ): MemoryRelation[] {
    return drafts.map((draft) => {
      if (draft.targetSlug === source.slug) {
        throw new AppError('VALIDATION_ERROR', 'Memory cannot relate to itself');
      }
      const target = this.memories.find((memory) => memory.slug === draft.targetSlug);
      if (target) {
        if (target.id === source.id) {
          throw new AppError('VALIDATION_ERROR', 'Memory cannot relate to itself');
        }
        if (target.scope === 'project'
          && (source.scope === 'global' || source.workspacePath !== target.workspacePath)) {
          throw new AppError('VALIDATION_ERROR', 'Memory relation crosses workspace visibility');
        }
        return {
          kind: draft.kind,
          targetId: target.id,
          targetSlug: target.slug,
          targetDescription: target.description,
          availability: 'available',
        };
      }
      const missing = existing?.relations.find((relation) => (
        relation.kind === draft.kind
        && relation.targetSlug === draft.targetSlug
        && relation.availability === 'missing'
      ));
      if (missing) return { ...missing };
      throw new AppError('NOT_FOUND', `Memory relation target is unavailable: ${draft.targetSlug}`);
    });
  }

  private assertMembershipAvailable(): void {
    if (this.activeMembership || this.organizerMembershipLock) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory membership operation is active');
    }
  }

  private assertTargetsAvailable(memoryIds: string[]): void {
    const duplicate = memoryIds.find((memoryId) => (
      this.activeTargets.has(memoryId) || this.organizerTargetLocks.has(memoryId)
    ));
    if (duplicate) {
      throw new AppError('VALIDATION_ERROR', `Another Memory target operation is active: ${duplicate}`);
    }
  }

  private lockTargets(transaction: MemoryTargetTransaction, memoryIds: string[]): void {
    const active = cloneTransaction(transaction) as MemoryTargetTransaction;
    memoryIds.forEach((memoryId) => this.activeTargets.set(memoryId, active));
  }

  private assertCurrentMembership(transaction: MemoryMembershipTransaction): void {
    if (!this.activeMembership || !transactionsMatch(this.activeMembership, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Memory membership transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private assertCurrentTargets(transaction: MemoryTargetTransaction, memoryIds: string[]): void {
    if (memoryIds.some((memoryId) => {
      const active = this.activeTargets.get(memoryId);
      return !active || !transactionsMatch(active, transaction);
    })) {
      throw new AppError('VALIDATION_ERROR', 'Memory target transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private releaseTransaction(transaction: MemoryStoreTransaction): void {
    if (this.activeMembership && transactionsMatch(this.activeMembership, transaction)) {
      this.activeMembership = null;
    }
    for (const [memoryId, active] of this.activeTargets) {
      if (transactionsMatch(active, transaction)) this.activeTargets.delete(memoryId);
    }
  }

  private assertCatalogRevision(expected: number): void {
    if (this.catalogRevision !== expected) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog revision is stale');
    }
  }

  private assertMemoryRevision(memory: MemoryDetail, expected: number): void {
    if (memory.revision !== expected) {
      throw new AppError('VALIDATION_ERROR', `Memory revision is stale: ${memory.id}`);
    }
  }

  private assertAffectedRevisions(expected: Array<{ memoryId: string; revision: number }>): void {
    for (const entry of expected) {
      const current = this.memories.find((memory) => memory.id === entry.memoryId);
      if (!current || current.revision !== entry.revision) {
        throw new AppError('VALIDATION_ERROR', `Memory dependency revision is stale: ${entry.memoryId}`);
      }
    }
  }

  private assertOperationId(operationId: string): void {
    if (!/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(operationId)) {
      throw new AppError('VALIDATION_ERROR', 'Memory operation ID is invalid');
    }
  }

  private assertOrganizerSettingsAvailable(): void {
    if (this.activeOrganizerSettings) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory Organizer settings update is active');
    }
  }

  private assertOrganizerApplyAvailable(): void {
    if (this.activeOrganizerApply) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory Organizer apply is active');
    }
  }

  private assertOrganizerMemoryClearAvailable(): void {
    if (this.activeOrganizerMemoryClear) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory clear is active');
    }
  }

  private assertOrganizerHistoryClearAvailable(): void {
    if (this.activeOrganizerHistoryClear) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory Organizer history clear is active');
    }
  }

  private assertNoOrganizerWriteConflict(): void {
    if (this.activeOrganizerSettings
      || this.activeOrganizerRun
      || this.activeOrganizerApply
      || this.activeOrganizerMemoryClear) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory Organizer operation is active');
    }
  }

  private assertCurrentOrganizerSettings(transaction: MemoryOrganizerSettingsTransaction): void {
    if (!organizerTransactionsMatch(this.activeOrganizerSettings, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer settings transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private assertCurrentOrganizerRun(transaction: MemoryOrganizerRunTransaction): void {
    if (!organizerTransactionsMatch(this.activeOrganizerRun, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer run transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private assertCurrentOrganizerApply(transaction: MemoryOrganizerApplyTransaction): void {
    if (!organizerTransactionsMatch(this.activeOrganizerApply, transaction)
      || (transaction.membershipLocked && this.organizerMembershipLock !== transaction.operationId)
      || transaction.affectedRevisions.some((entry) => !this.organizerTargetLocks.has(entry.memoryId))) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer apply transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private assertCurrentOrganizerHistoryClear(
    transaction: MemoryOrganizerHistoryClearTransaction,
  ): void {
    if (!organizerTransactionsMatch(this.activeOrganizerHistoryClear, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer history clear is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private assertCurrentOrganizerMemoryClear(transaction: MemoryOrganizerClearMemoryTransaction): void {
    if (!organizerTransactionsMatch(this.activeOrganizerMemoryClear, transaction)
      || this.organizerMembershipLock !== transaction.operationId
      || transaction.affectedRevisions.some((entry) => !this.organizerTargetLocks.has(entry.memoryId))) {
      throw new AppError('VALIDATION_ERROR', 'Memory clear transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private currentApplySelection(input: MemoryOrganizerApplyInput): {
    run: MemoryOrganizerRunDetail;
    decisions: MemoryOrganizerDecision[];
  } {
    if (input.expectedCatalogRevision !== this.catalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog revision is stale');
    }
    const run = this.organizerRuns.find((candidate) => candidate.id === input.runId);
    if (!run) throw new AppError('NOT_FOUND', 'Memory Organizer run was not found');
    if (run.status !== 'completed' || run.phase === 'failed') {
      throw new AppError('VALIDATION_ERROR', 'Only completed Memory Organizer runs can be applied');
    }
    if (run.revision !== input.expectedRunRevision) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer run revision is stale');
    }
    if (run.catalogRevision !== input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer plan catalog revision is stale');
    }
    const acknowledged = new Set(input.acknowledgedDecisionIds);
    const decisions = input.decisionIds.map((decisionId) => {
      const decision = run.decisions.find((candidate) => candidate.id === decisionId);
      if (!decision) throw new AppError('VALIDATION_ERROR', `Memory Organizer decision is missing: ${decisionId}`);
      if (!decision.eligible || decision.applyState !== 'pending') {
        throw new AppError('VALIDATION_ERROR', `Memory Organizer decision cannot be applied: ${decisionId}`);
      }
      if (decision.requiresAcknowledgement && !acknowledged.has(decisionId)) {
        throw new AppError('VALIDATION_ERROR', `Memory Organizer decision requires acknowledgement: ${decisionId}`);
      }
      if (decision.action !== 'merge-into'
        && decision.action !== 'delete'
        && decision.action !== 'mark-review') {
        throw new AppError('VALIDATION_ERROR', `Memory Organizer decision action cannot mutate: ${decisionId}`);
      }
      if (!organizerDecisionStillCurrent(decision, this.memories)) {
        throw new AppError('VALIDATION_ERROR', `Memory Organizer decision is stale: ${decisionId}`);
      }
      return cloneOrganizerDecision(decision);
    });
    return { run: cloneMemoryOrganizerRunDetail(run), decisions };
  }

  private releaseOrganizerApply(transaction: MemoryOrganizerApplyTransaction): void {
    if (this.organizerMembershipLock === transaction.operationId) this.organizerMembershipLock = null;
    transaction.affectedRevisions.forEach((entry) => this.organizerTargetLocks.delete(entry.memoryId));
    this.activeOrganizerApply = null;
  }

  private releaseOrganizerMemoryClear(transaction: MemoryOrganizerClearMemoryTransaction): void {
    if (this.organizerMembershipLock === transaction.operationId) this.organizerMembershipLock = null;
    transaction.affectedRevisions.forEach((entry) => this.organizerTargetLocks.delete(entry.memoryId));
    this.activeOrganizerMemoryClear = null;
  }

  private nextMutationTimestamp(requested: string): string {
    const requestedTime = Date.parse(requested);
    if (Number.isNaN(requestedTime)) {
      throw new AppError('VALIDATION_ERROR', 'Memory mutation timestamp is invalid');
    }
    const latest = this.memories.reduce(
      (maximum, memory) => Math.max(maximum, Date.parse(memory.updatedAt)),
      Number.NEGATIVE_INFINITY,
    );
    return new Date(Math.max(requestedTime, latest + 1)).toISOString();
  }

  private validatedResult(result: MemoryMutationResult): MemoryMutationResult {
    const error = memoryMutationResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneMemoryMutationResult(result);
  }
}

type OrganizerStoreTransaction =
  | MemoryOrganizerSettingsTransaction
  | MemoryOrganizerRunTransaction
  | MemoryOrganizerApplyTransaction
  | MemoryOrganizerHistoryClearTransaction
  | MemoryOrganizerClearMemoryTransaction;

function cloneOrganizerSettingsTransaction(
  transaction: MemoryOrganizerSettingsTransaction,
): MemoryOrganizerSettingsTransaction {
  return { ...transaction, input: cloneMemoryOrganizerSettingsUpdateInput(transaction.input) };
}

function cloneOrganizerRunTransaction(
  transaction: MemoryOrganizerRunTransaction,
): MemoryOrganizerRunTransaction {
  return {
    ...transaction,
    input: { ...transaction.input },
    settings: cloneMemoryOrganizerSettings(transaction.settings),
    entries: transaction.entries.map(cloneMemoryDetail),
    quota: cloneMemoryQuotaSummary(transaction.quota),
  };
}

function cloneOrganizerApplyTransaction(
  transaction: MemoryOrganizerApplyTransaction,
): MemoryOrganizerApplyTransaction {
  return {
    ...transaction,
    input: cloneMemoryOrganizerApplyInput(transaction.input),
    affectedRevisions: transaction.affectedRevisions.map((entry) => ({ ...entry })),
  };
}

function cloneOrganizerClearMemoryTransaction(
  transaction: MemoryOrganizerClearMemoryTransaction,
): MemoryOrganizerClearMemoryTransaction {
  return {
    ...transaction,
    input: { ...transaction.input },
    affectedRevisions: transaction.affectedRevisions.map((entry) => ({ ...entry })),
  };
}

function organizerTransactionsMatch(
  left: OrganizerStoreTransaction | null,
  right: OrganizerStoreTransaction,
): boolean {
  return Boolean(left
    && left.kind === right.kind
    && left.operationId === right.operationId
    && left.generation === right.generation);
}

function createRunningOrganizerRun(
  transaction: MemoryOrganizerRunTransaction,
  startedAt: string,
): MemoryOrganizerRunDetail {
  const run: MemoryOrganizerRunDetail = {
    id: transaction.runId,
    revision: 1,
    trigger: 'manual',
    status: 'running',
    phase: 'scan',
    targetScope: transaction.settings.targetScope,
    workspacePath: transaction.input.workspacePath,
    mode: transaction.settings.mode,
    model: transaction.settings.model!,
    startedAt,
    completedAt: null,
    catalogRevision: transaction.catalogRevision,
    inputCount: 0,
    finalCount: 0,
    clusterCount: 0,
    compressionRatio: 0,
    tokenUsage: { input: 0, output: 0, total: 0 },
    quotaHeadroomAtStart: tightestQuotaHeadroom(transaction.quota),
    actionCounts: emptyMemoryOrganizerActionCounts(),
    reviewNoteCount: 0,
    rejectionCount: 0,
    appliedDecisionCount: 0,
    totalDecisionCount: 0,
    failureMessage: null,
    settings: cloneMemoryOrganizerSettings(transaction.settings),
    reviewNotes: [],
    rejectionBuckets: [],
    decisions: [],
  };
  const error = memoryOrganizerRunDetailValidationError(run);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return run;
}

function createCompletedOrganizerRun(
  transaction: MemoryOrganizerRunTransaction,
  running: MemoryOrganizerRunDetail,
  completedAt: string,
): MemoryOrganizerRunDetail {
  const entries = transaction.entries
    .filter((memory) => memory.type !== 'daily')
    .filter((memory) => memoryMatchesOrganizerScope(
      memory,
      transaction.settings.targetScope,
      transaction.input.workspacePath,
    ))
    .sort((left, right) => left.slug.localeCompare(right.slug, 'en-US'));
  const decisions = createOrganizerPlan(transaction.runId, entries);
  const removedByPlan = decisions.reduce((total, decision) => (
    total + (decision.action === 'merge-into' ? decision.sources.length : 0)
      + (decision.action === 'delete' ? decision.sources.length : 0)
  ), 0);
  const inputCount = entries.length;
  const finalCount = Math.max(0, inputCount - removedByPlan);
  const tokenInput = inputCount * 180 + decisions.length * 37;
  const tokenOutput = decisions.length * 84 + (inputCount > 0 ? 120 : 0);
  const rejectionBuckets = decisions.some((decision) => decision.risk === 'protected')
    ? [{
      code: 'protected-entry',
      label: 'Protected Memory',
      count: 1,
      details: ['Protected decisions remain non-applyable.'],
    }]
    : [];
  return rebuildOrganizerRun({
    ...cloneMemoryOrganizerRunDetail(running),
    revision: running.revision + 1,
    status: 'completed',
    phase: 'completed',
    completedAt: normalizedOrganizerTimestamp(completedAt, running.startedAt),
    inputCount,
    finalCount,
    clusterCount: inputCount === 0 ? 0 : Math.max(1, Math.ceil(inputCount / 3)),
    compressionRatio: inputCount === 0 ? 0 : Number((finalCount / inputCount).toFixed(3)),
    tokenUsage: { input: tokenInput, output: tokenOutput, total: tokenInput + tokenOutput },
    failureMessage: null,
    reviewNotes: decisions.length > 0
      ? [
        'Manual run staged decisions without mutating canonical Memory.',
        'Protected and destructive decisions require explicit review.',
      ]
      : ['No ordinary Memory matched the selected scope.'],
    rejectionBuckets,
    decisions,
  });
}

function createOrganizerPlan(runId: string, entries: MemoryDetail[]): MemoryOrganizerDecision[] {
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));
  const decisions: MemoryOrganizerDecision[] = [];
  const represented = new Set<string>();
  const add = (decision: MemoryOrganizerDecision) => {
    decisions.push(decision);
    decision.affectedSlugs.forEach((slug) => represented.add(slug));
  };
  const keep = bySlug.get('response-style-preference') ?? entries.find((entry) => entry.scope === 'global');
  if (keep) add(createKeepDecision(runId, keep));
  const mergeSource = bySlug.get('untyped-memory-draft');
  const mergeTarget = bySlug.get('mock-first-memory-browser');
  if (mergeSource && mergeTarget) add(createMergeDecision(runId, mergeSource, mergeTarget));
  const rejected = bySlug.get('production-search-parity');
  if (rejected) add(createDeleteDecision(runId, rejected));
  const review = bySlug.get('chinese-search-notes')
    ?? entries.find((entry) => entry.reviewStatus === 'reviewed' && !represented.has(entry.slug));
  if (review && !represented.has(review.slug)) add(createMarkReviewDecision(runId, review));
  const rewrite = bySlug.get('content-truth-source');
  if (rewrite && !represented.has(rewrite.slug)) add(createRewriteDecision(runId, rewrite));
  for (const entry of entries) {
    if (!represented.has(entry.slug)) add(createKeepDecision(runId, entry));
  }
  return decisions.slice(0, 40).map(cloneOrganizerDecision);
}

function createKeepDecision(runId: string, memory: MemoryDetail): MemoryOrganizerDecision {
  return {
    id: organizerDecisionId(runId, 'keep', memory.slug),
    action: 'keep',
    risk: 'protected',
    reason: 'The entry is distinct and remains useful in its current form.',
    affectedSlugs: [memory.slug],
    sources: [organizerEntryRef(memory)],
    target: null,
    targetDraft: null,
    eligible: false,
    defaultSelected: false,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'not-applicable',
  };
}

function createMergeDecision(
  runId: string,
  source: MemoryDetail,
  target: MemoryDetail,
): MemoryOrganizerDecision {
  const aliases = [...new Set([...target.aliases, ...source.aliases, source.slug])].slice(0, 12);
  return {
    id: organizerDecisionId(runId, 'merge', source.slug),
    action: 'merge-into',
    risk: 'low',
    reason: 'The historical draft is covered by the current typed Memory boundary.',
    affectedSlugs: [source.slug, target.slug],
    sources: [organizerEntryRef(source)],
    target: organizerEntryRef(target),
    targetDraft: {
      description: target.description,
      body: `${target.body}\n\nConsolidated context: ${source.description}`,
      confidence: target.confidence,
      sourceQuote: target.sourceQuote,
      reasoning: target.reasoning,
      aliases,
      relations: target.relations.map((relation) => ({
        kind: relation.kind,
        targetSlug: relation.targetSlug,
      })),
    },
    eligible: true,
    defaultSelected: true,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'pending',
  };
}

function createDeleteDecision(runId: string, memory: MemoryDetail): MemoryOrganizerDecision {
  return {
    id: organizerDecisionId(runId, 'delete', memory.slug),
    action: 'delete',
    risk: 'high',
    reason: 'The entry records a rejected assumption that conflicts with the current Mock contract.',
    affectedSlugs: [memory.slug],
    sources: [organizerEntryRef(memory)],
    target: null,
    targetDraft: null,
    eligible: true,
    defaultSelected: false,
    requiresAcknowledgement: true,
    acknowledgementText: `Delete ${memory.slug}.`,
    applyState: 'pending',
  };
}

function createMarkReviewDecision(runId: string, memory: MemoryDetail): MemoryOrganizerDecision {
  return {
    id: organizerDecisionId(runId, 'review', memory.slug),
    action: 'mark-review',
    risk: 'low',
    reason: 'The entry should return to the review queue before consolidation.',
    affectedSlugs: [memory.slug],
    sources: [organizerEntryRef(memory)],
    target: null,
    targetDraft: null,
    eligible: true,
    defaultSelected: true,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'pending',
  };
}

function createRewriteDecision(runId: string, memory: MemoryDetail): MemoryOrganizerDecision {
  return {
    id: organizerDecisionId(runId, 'rewrite', memory.slug),
    action: 'rewrite-hint',
    risk: 'protected',
    reason: 'Tighten the evidence wording in a future authored edit without automatic mutation.',
    affectedSlugs: [memory.slug],
    sources: [organizerEntryRef(memory)],
    target: null,
    targetDraft: null,
    eligible: false,
    defaultSelected: false,
    requiresAcknowledgement: false,
    acknowledgementText: null,
    applyState: 'not-applicable',
  };
}

function organizerEntryRef(memory: MemoryDetail) {
  return { id: memory.id, slug: memory.slug, expectedRevision: memory.revision };
}

function organizerDecisionId(runId: string, action: string, slug: string): string {
  return `decision:${runId}:${action}:${slug}`;
}

function collectOrganizerAffectedRevisions(
  decisions: MemoryOrganizerDecision[],
): Array<{ memoryId: string; revision: number }> {
  const revisions = new Map<string, number>();
  for (const decision of decisions) {
    for (const entry of [...decision.sources, ...(decision.target ? [decision.target] : [])]) {
      const existing = revisions.get(entry.id);
      if (existing !== undefined && existing !== entry.expectedRevision) {
        throw new AppError('VALIDATION_ERROR', `Memory Organizer entry revisions conflict: ${entry.id}`);
      }
      revisions.set(entry.id, entry.expectedRevision);
    }
  }
  return [...revisions].map(([memoryId, revision]) => ({ memoryId, revision }));
}

function organizerDecisionStillCurrent(
  decision: MemoryOrganizerDecision,
  memories: MemoryDetail[],
): boolean {
  return [...decision.sources, ...(decision.target ? [decision.target] : [])].every((entry) => {
    const memory = memories.find((candidate) => candidate.id === entry.id);
    return memory?.slug === entry.slug && memory.revision === entry.expectedRevision;
  });
}

function memoryMatchesOrganizerScope(
  memory: MemoryDetail,
  targetScope: MemoryOrganizerTargetScope,
  workspacePath: string | null,
): boolean {
  switch (targetScope) {
    case 'all': return true;
    case 'global': return memory.scope === 'global';
    case 'projects': return memory.scope === 'project';
    case 'current-project': return memory.scope === 'project' && memory.workspacePath === workspacePath;
    default: return assertNever(targetScope);
  }
}

function applyOrganizerDecisions(
  sourceMemories: MemoryDetail[],
  decisions: MemoryOrganizerDecision[],
  committedAt: string,
): { memories: MemoryDetail[]; updatedMemoryIds: string[]; deletedMemoryIds: string[] } {
  const originals = new Map(sourceMemories.map((memory) => [memory.id, cloneMemoryDetail(memory)]));
  let memories = sourceMemories.map(cloneMemoryDetail);
  const updated = new Set<string>();
  const deleted = new Set<string>();
  const ordered = [...decisions].sort((left, right) => (
    organizerApplyOrder(left.action) - organizerApplyOrder(right.action)
      || left.id.localeCompare(right.id, 'en-US')
  ));
  for (const decision of ordered) {
    if (decision.action === 'merge-into') {
      const targetRef = decision.target!;
      const target = memories.find((memory) => memory.id === targetRef.id);
      if (!target || !decision.targetDraft) {
        throw new AppError('VALIDATION_ERROR', `Memory Organizer merge target is missing: ${decision.id}`);
      }
      const confidence = resolveMemoryConfidence(
        decision.targetDraft.confidence,
        decision.targetDraft.sourceQuote,
      );
      const relations = materializeOrganizerRelations(memories, decision.targetDraft.relations, target);
      const nextTarget: MemoryDetail = {
        ...cloneMemoryDetail(target),
        description: decision.targetDraft.description,
        body: decision.targetDraft.body,
        confidence: confidence.confidence,
        confidenceAutoDowngraded: confidence.confidenceAutoDowngraded,
        sourceQuote: decision.targetDraft.sourceQuote,
        reasoning: decision.targetDraft.reasoning,
        aliases: [...decision.targetDraft.aliases],
        relations,
        relationCounts: relationCounts(relations),
      };
      memories = memories.map((memory) => {
        if (memory.id === nextTarget.id) return nextTarget;
        const hasInbound = memory.relations.some((relation) => (
          relation.availability === 'available' && relation.targetId === nextTarget.id
        ));
        if (!hasInbound || target.description === nextTarget.description) return cloneMemoryDetail(memory);
        updated.add(memory.id);
        return {
          ...cloneMemoryDetail(memory),
          relations: memory.relations.map((relation) => relation.targetId === nextTarget.id
            ? { ...relation, targetDescription: nextTarget.description }
            : { ...relation }),
        };
      });
      updated.add(nextTarget.id);
      for (const source of decision.sources) {
        ({ memories } = deleteOrganizerMemory(memories, source.id, updated, deleted));
      }
    } else if (decision.action === 'mark-review') {
      for (const source of decision.sources) {
        const current = memories.find((memory) => memory.id === source.id);
        if (!current) throw new AppError('VALIDATION_ERROR', `Memory Organizer review target is missing: ${source.id}`);
        memories = memories.map((memory) => memory.id === source.id
          ? { ...cloneMemoryDetail(memory), reviewStatus: 'unreviewed' }
          : cloneMemoryDetail(memory));
        updated.add(source.id);
      }
    } else if (decision.action === 'delete') {
      for (const source of decision.sources) {
        ({ memories } = deleteOrganizerMemory(memories, source.id, updated, deleted));
      }
    } else {
      throw new AppError('VALIDATION_ERROR', `Memory Organizer action is not applyable: ${decision.action}`);
    }
  }
  const normalized = memories.map((memory) => {
    const original = originals.get(memory.id);
    if (!original || !updated.has(memory.id)) return cloneMemoryDetail(memory);
    return {
      ...cloneMemoryDetail(memory),
      revision: original.revision + 1,
      updatedAt: committedAt,
    };
  });
  deleted.forEach((id) => updated.delete(id));
  return {
    memories: normalized,
    updatedMemoryIds: [...updated].sort((left, right) => left.localeCompare(right, 'en-US')),
    deletedMemoryIds: [...deleted].sort((left, right) => left.localeCompare(right, 'en-US')),
  };
}

function deleteOrganizerMemory(
  memories: MemoryDetail[],
  memoryId: string,
  updated: Set<string>,
  deleted: Set<string>,
): { memories: MemoryDetail[] } {
  if (!memories.some((memory) => memory.id === memoryId)) {
    throw new AppError('VALIDATION_ERROR', `Memory Organizer delete target is missing: ${memoryId}`);
  }
  deleted.add(memoryId);
  return {
    memories: memories
      .filter((memory) => memory.id !== memoryId)
      .map((memory) => {
        const hasInbound = memory.relations.some((relation) => (
          relation.availability === 'available' && relation.targetId === memoryId
        ));
        if (!hasInbound) return cloneMemoryDetail(memory);
        updated.add(memory.id);
        return {
          ...cloneMemoryDetail(memory),
          relations: memory.relations.map((relation) => relation.targetId === memoryId
            ? { ...relation, targetId: null, availability: 'missing' }
            : { ...relation }),
        };
      }),
  };
}

function materializeOrganizerRelations(
  memories: MemoryDetail[],
  drafts: MemoryRelationDraft[],
  source: MemoryDetail,
): MemoryRelation[] {
  return drafts.map((draft) => {
    const target = memories.find((memory) => memory.slug === draft.targetSlug);
    if (target) {
      if (target.id === source.id) throw new AppError('VALIDATION_ERROR', 'Memory cannot relate to itself');
      if (target.scope === 'project'
        && (source.scope === 'global' || source.workspacePath !== target.workspacePath)) {
        throw new AppError('VALIDATION_ERROR', 'Memory relation crosses workspace visibility');
      }
      return {
        kind: draft.kind,
        targetId: target.id,
        targetSlug: target.slug,
        targetDescription: target.description,
        availability: 'available',
      };
    }
    const missing = source.relations.find((relation) => (
      relation.kind === draft.kind
      && relation.targetSlug === draft.targetSlug
      && relation.availability === 'missing'
    ));
    if (missing) return { ...missing };
    throw new AppError('NOT_FOUND', `Memory relation target is unavailable: ${draft.targetSlug}`);
  });
}

function organizerApplyOrder(action: MemoryOrganizerDecision['action']): number {
  switch (action) {
    case 'merge-into': return 0;
    case 'mark-review': return 1;
    case 'delete': return 2;
    case 'keep':
    case 'rewrite-hint': return 3;
    default: return assertNever(action);
  }
}

function rebuildOrganizerRun(run: MemoryOrganizerRunDetail): MemoryOrganizerRunDetail {
  const actionCounts = emptyMemoryOrganizerActionCounts();
  run.decisions.forEach((decision) => { actionCounts[decision.action] += 1; });
  const rebuilt: MemoryOrganizerRunDetail = {
    ...cloneMemoryOrganizerRunDetail(run),
    actionCounts,
    reviewNoteCount: run.reviewNotes.length,
    rejectionCount: run.rejectionBuckets.reduce((total, bucket) => total + bucket.count, 0),
    appliedDecisionCount: run.decisions.filter((decision) => decision.applyState === 'applied').length,
    totalDecisionCount: run.decisions.length,
  };
  const error = memoryOrganizerRunDetailValidationError(rebuilt);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return rebuilt;
}

function boundedOrganizerHistory(runs: MemoryOrganizerRunDetail[]): MemoryOrganizerRunDetail[] {
  const next = runs.map(cloneMemoryOrganizerRunDetail);
  while (next.length > MEMORY_ORGANIZER_MAX_HISTORY) {
    const removable = next
      .map((run, index) => ({ run, index }))
      .filter(({ run }) => run.status !== 'running')
      .sort((left, right) => compareOrganizerRuns(left.run, right.run))
      .at(-1);
    if (!removable) throw new AppError('VALIDATION_ERROR', 'Memory Organizer history is full');
    next.splice(removable.index, 1);
  }
  return next;
}

function compareOrganizerRuns(left: MemoryOrganizerRunSummary, right: MemoryOrganizerRunSummary): number {
  return Date.parse(right.startedAt) - Date.parse(left.startedAt)
    || left.id.localeCompare(right.id, 'en-US');
}

function normalizedOrganizerTimestamp(requested: string, floor: string): string {
  const requestedTime = Date.parse(requested);
  const floorTime = Date.parse(floor);
  if (Number.isNaN(requestedTime) || Number.isNaN(floorTime)) {
    throw new AppError('VALIDATION_ERROR', 'Memory Organizer timestamp is invalid');
  }
  return new Date(Math.max(requestedTime, floorTime + 1)).toISOString();
}

function latestMemoryTimestamp(memories: MemoryDetail[]): string {
  if (memories.length === 0) return '1970-01-01T00:00:00.000Z';
  return memories.reduce((latest, memory) => (
    Date.parse(memory.updatedAt) > Date.parse(latest) ? memory.updatedAt : latest
  ), memories[0].updatedAt);
}

function tightestQuotaHeadroom(quota: MemoryQuotaSummary): number {
  return quota.rows.reduce((headroom, row) => Math.min(headroom, row.headroom), MEMORY_ORGANIZER_SCOPE_LIMIT);
}

function quotaKey(value: { scope: MemoryScope; workspacePath: string | null }): string {
  return `${value.scope}:${value.workspacePath ?? ''}`;
}

function canonicalWorkspacePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim() && value.length <= 512;
}

function cloneOrganizerDecision(decision: MemoryOrganizerDecision): MemoryOrganizerDecision {
  return cloneMemoryOrganizerDecision(decision);
}

function relationCounts(relations: MemoryRelation[]): MemoryDetail['relationCounts'] {
  return {
    supersedes: relations.filter((relation) => relation.kind === 'supersedes').length,
    conflictsWith: relations.filter((relation) => relation.kind === 'conflicts-with').length,
  };
}

function memoryStateValidationError(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MEMORY_MAX_ENTRIES) {
    return 'Memory fixtures must be a bounded array';
  }
  const fixtures = value as MemoryDetail[];
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const memory of fixtures) {
    const error = memoryDetailValidationError(memory);
    if (error) return error;
    if (ids.has(memory.id)) return `Duplicate Memory fixture ID: ${memory.id}`;
    if (slugs.has(memory.slug)) return `Duplicate Memory fixture slug: ${memory.slug}`;
    ids.add(memory.id);
    slugs.add(memory.slug);
  }
  for (const memory of fixtures) {
    for (const relation of memory.relations) {
      if (relation.availability !== 'available') continue;
      const target = fixtures.find((candidate) => candidate.id === relation.targetId);
      if (!target
        || target.id === memory.id
        || target.slug !== relation.targetSlug
        || target.description !== relation.targetDescription) {
        return `Memory relation target is inconsistent: ${memory.slug}:${relation.targetSlug}`;
      }
      if (target.scope === 'project'
        && (memory.scope === 'global' || memory.workspacePath !== target.workspacePath)) {
        return `Available Memory relation crosses workspace visibility: ${memory.slug}:${relation.targetSlug}`;
      }
    }
  }
  return null;
}

function cloneTransaction(transaction: MemoryStoreTransaction): MemoryStoreTransaction {
  switch (transaction.kind) {
    case 'create':
      return { ...transaction, input: cloneMemoryCreateInput(transaction.input) };
    case 'update':
      return {
        ...transaction,
        input: cloneMemoryUpdateInput(transaction.input),
        affectedRevisions: transaction.affectedRevisions.map((entry) => ({ ...entry })),
      };
    case 'delete':
      return {
        ...transaction,
        input: cloneMemoryDeleteInput(transaction.input),
        affectedRevisions: transaction.affectedRevisions.map((entry) => ({ ...entry })),
      };
    case 'accept':
      return { ...transaction, input: { ...transaction.input } };
    default:
      return assertNever(transaction);
  }
}

function transactionsMatch(left: MemoryStoreTransaction, right: MemoryStoreTransaction): boolean {
  return left.kind === right.kind
    && left.operationId === right.operationId
    && left.generation === right.generation;
}

function compareBrowseCandidates(
  left: { memory: MemoryDetail; match: { field: MemoryMatchField } | null },
  right: { memory: MemoryDetail; match: { field: MemoryMatchField } | null },
  searching: boolean,
): number {
  if (searching && left.match && right.match) {
    const fieldDifference = MEMORY_MATCH_FIELDS.indexOf(left.match.field)
      - MEMORY_MATCH_FIELDS.indexOf(right.match.field);
    if (fieldDifference !== 0) return fieldDifference;
  }
  const timeDifference = Date.parse(right.memory.updatedAt) - Date.parse(left.memory.updatedAt);
  return timeDifference || left.memory.slug.localeCompare(right.memory.slug, 'en-US');
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory transaction: ${String(value)}`);
}
