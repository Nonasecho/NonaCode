import type {
  MemoryEditableDraft,
  MemoryRelationDraft,
} from '../../../domain/memory';
import {
  MEMORY_CONFIDENCE_LEVELS,
  MEMORY_RELATION_KINDS,
} from '../../../domain/memory';
import type {
  MemoryOrganizerActionCounts,
  MemoryOrganizerApplyResult,
  MemoryOrganizerClearMemoryResult,
  MemoryOrganizerDecision,
  MemoryOrganizerEntryRef,
  MemoryOrganizerHistoryClearResult,
  MemoryOrganizerHistorySnapshot,
  MemoryOrganizerModelRef,
  MemoryOrganizerRejectionBucket,
  MemoryOrganizerRunDetail,
  MemoryOrganizerRunSummary,
  MemoryOrganizerSettings,
  MemoryOrganizerSettingsDraft,
  MemoryOrganizerTokenUsage,
  MemoryQuotaRow,
  MemoryQuotaScopeKey,
  MemoryQuotaSummary,
} from '../../../domain/memoryOrganizer';
import {
  MEMORY_SCOPES,
} from '../../../domain/memory';
import {
  MEMORY_ORGANIZER_ACTIONS,
  MEMORY_ORGANIZER_APPLY_STATES,
  MEMORY_ORGANIZER_FREQUENCIES,
  MEMORY_ORGANIZER_HISTORY_FILTERS,
  MEMORY_ORGANIZER_MODES,
  MEMORY_ORGANIZER_PHASES,
  MEMORY_ORGANIZER_RISKS,
  MEMORY_ORGANIZER_RUN_STATUSES,
  MEMORY_ORGANIZER_RUN_TRIGGERS,
  MEMORY_ORGANIZER_TARGET_SCOPES,
  MEMORY_QUOTA_LEVELS,
  memoryOrganizerApplyResultValidationError,
  memoryOrganizerClearMemoryResultValidationError,
  memoryOrganizerHistoryClearResultValidationError,
  memoryOrganizerHistorySnapshotValidationError,
  memoryOrganizerModelCatalogValidationError,
  memoryOrganizerRunDetailValidationError,
  memoryOrganizerRunSummaryValidationError,
  memoryOrganizerSettingsValidationError,
  memoryQuotaSummaryValidationError,
} from '../../../domain/memoryOrganizer';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
  expectValueArray,
} from './validation';

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}

export function mapMemoryOrganizerModelCatalogIpc(value: unknown): MemoryOrganizerModelRef[] {
  const context = 'memory organizer model catalog';
  const models = expectValueArray(value, context);
  const projected = models.map((item, index) => mapModelRef(item, `${context} item ${index}`));
  const error = memoryOrganizerModelCatalogValidationError(projected);
  if (error) throw invalidDomain(context, error);
  return projected.map((model) => ({ ...model }));
}

export function mapMemoryOrganizerSettingsIpc(value: unknown): MemoryOrganizerSettings {
  const context = 'memory organizer settings';
  const dto = expectRecord(value, context);
  const settings: MemoryOrganizerSettings = {
    ...mapSettingsDraftFields(dto, context),
    revision: expectNumber(dto, 'revision', context),
    nextRunAt: expectNullableString(dto, 'nextRunAt', context),
  };
  const error = memoryOrganizerSettingsValidationError(settings);
  if (error) throw invalidDomain(context, error);
  return settings;
}

export function mapMemoryQuotaSummaryIpc(value: unknown): MemoryQuotaSummary {
  const context = 'memory quota summary';
  const dto = expectRecord(value, context);
  const rows = expectArray(dto, 'rows', context).map((row, index) =>
    mapQuotaRow(row, `${context} row ${index}`),
  );
  const tightestRaw = dto.tightestScope;
  const tightestScope =
    tightestRaw === null ? null : mapQuotaScopeKey(tightestRaw, `${context} tightestScope`);
  const summary: MemoryQuotaSummary = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    generatedAt: expectString(dto, 'generatedAt', context),
    rows,
    tightestScope,
    level: expectEnum(dto, 'level', MEMORY_QUOTA_LEVELS, context),
  };
  const error = memoryQuotaSummaryValidationError(summary);
  if (error) throw invalidDomain(context, error);
  return summary;
}

export function mapMemoryOrganizerHistorySnapshotIpc(value: unknown): MemoryOrganizerHistorySnapshot {
  const context = 'memory organizer history snapshot';
  const dto = expectRecord(value, context);
  const runs = expectArray(dto, 'runs', context).map((run, index) =>
    mapMemoryOrganizerRunSummaryIpc(run, `${context} run ${index}`),
  );
  const snapshot: MemoryOrganizerHistorySnapshot = {
    revision: expectNumber(dto, 'revision', context),
    statusFilter: expectEnum(dto, 'statusFilter', MEMORY_ORGANIZER_HISTORY_FILTERS, context),
    runs,
  };
  const error = memoryOrganizerHistorySnapshotValidationError(snapshot);
  if (error) throw invalidDomain(context, error);
  return snapshot;
}

export function mapMemoryOrganizerRunSummaryIpc(
  value: unknown,
  context = 'memory organizer run summary',
): MemoryOrganizerRunSummary {
  const summary = mapRunSummaryFields(expectRecord(value, context), context);
  const error = memoryOrganizerRunSummaryValidationError(summary);
  if (error) throw invalidDomain(context, error);
  return summary;
}

export function mapMemoryOrganizerRunDetailIpc(value: unknown): MemoryOrganizerRunDetail {
  const context = 'memory organizer run detail';
  const dto = expectRecord(value, context);
  const summary = mapRunSummaryFields(dto, context);
  const detail: MemoryOrganizerRunDetail = {
    ...summary,
    settings: mapMemoryOrganizerSettingsIpc(expectRecordField(dto, 'settings', context)),
    reviewNotes: expectArray(dto, 'reviewNotes', context).map((note, index) => {
      if (typeof note !== 'string') {
        throw invalidDomain(`${context} reviewNote ${index}`, 'must be a string');
      }
      return note;
    }),
    rejectionBuckets: expectArray(dto, 'rejectionBuckets', context).map((bucket, index) =>
      mapRejectionBucket(bucket, `${context} rejection bucket ${index}`),
    ),
    decisions: expectArray(dto, 'decisions', context).map((decision, index) =>
      mapDecision(decision, `${context} decision ${index}`),
    ),
  };
  const error = memoryOrganizerRunDetailValidationError(detail);
  if (error) throw invalidDomain(context, error);
  return detail;
}

export function mapMemoryOrganizerApplyResultIpc(value: unknown): MemoryOrganizerApplyResult {
  const context = 'memory organizer apply result';
  const dto = expectRecord(value, context);
  const result: MemoryOrganizerApplyResult = {
    run: mapMemoryOrganizerRunDetailIpc(expectRecordField(dto, 'run', context)),
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    appliedDecisionIds: expectArray(dto, 'appliedDecisionIds', context).map((id, index) => {
      if (typeof id !== 'string') {
        throw invalidDomain(`${context} appliedDecisionId ${index}`, 'must be a string');
      }
      return id;
    }),
    updatedMemoryIds: expectArray(dto, 'updatedMemoryIds', context).map((id, index) => {
      if (typeof id !== 'string') {
        throw invalidDomain(`${context} updatedMemoryId ${index}`, 'must be a string');
      }
      return id;
    }),
    deletedMemoryIds: expectArray(dto, 'deletedMemoryIds', context).map((id, index) => {
      if (typeof id !== 'string') {
        throw invalidDomain(`${context} deletedMemoryId ${index}`, 'must be a string');
      }
      return id;
    }),
  };
  const error = memoryOrganizerApplyResultValidationError(result);
  if (error) throw invalidDomain(context, error);
  return result;
}

export function mapMemoryOrganizerHistoryClearResultIpc(
  value: unknown,
): MemoryOrganizerHistoryClearResult {
  const context = 'memory organizer history clear result';
  const dto = expectRecord(value, context);
  const result: MemoryOrganizerHistoryClearResult = {
    historyRevision: expectNumber(dto, 'historyRevision', context),
    removedRunIds: expectArray(dto, 'removedRunIds', context).map((id, index) => {
      if (typeof id !== 'string') {
        throw invalidDomain(`${context} removedRunId ${index}`, 'must be a string');
      }
      return id;
    }),
    retainedActiveCount: expectNumber(dto, 'retainedActiveCount', context),
  };
  const error = memoryOrganizerHistoryClearResultValidationError(result);
  if (error) throw invalidDomain(context, error);
  return result;
}

export function mapMemoryOrganizerClearMemoryResultIpc(
  value: unknown,
): MemoryOrganizerClearMemoryResult {
  const context = 'memory organizer clear memory result';
  const dto = expectRecord(value, context);
  const result: MemoryOrganizerClearMemoryResult = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    deletedCount: expectNumber(dto, 'deletedCount', context),
    invalidatedDecisionCount: expectNumber(dto, 'invalidatedDecisionCount', context),
  };
  const error = memoryOrganizerClearMemoryResultValidationError(result);
  if (error) throw invalidDomain(context, error);
  return result;
}

// ---- nested mappers ----

function mapModelRef(value: unknown, context: string): MemoryOrganizerModelRef {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    providerId: expectString(dto, 'providerId', context),
    label: expectString(dto, 'label', context),
  };
}

function mapSettingsDraftFields(
  dto: Record<string, unknown>,
  context: string,
): MemoryOrganizerSettingsDraft {
  const modelRaw = dto.model;
  const model =
    modelRaw === null ? null : mapModelRef(modelRaw, `${context} model`);
  return {
    enabled: expectBoolean(dto, 'enabled', context),
    model,
    frequency: expectEnum(dto, 'frequency', MEMORY_ORGANIZER_FREQUENCIES, context),
    localTime: expectString(dto, 'localTime', context),
    weekday:
      dto.weekday === null
        ? null
        : expectNumber(dto, 'weekday', context),
    targetScope: expectEnum(dto, 'targetScope', MEMORY_ORGANIZER_TARGET_SCOPES, context),
    mode: expectEnum(dto, 'mode', MEMORY_ORGANIZER_MODES, context),
  };
}

function mapQuotaScopeKey(value: unknown, context: string): MemoryQuotaScopeKey {
  const dto = expectRecord(value, context);
  return {
    scope: expectEnum(dto, 'scope', MEMORY_SCOPES, context),
    workspacePath: expectNullableString(dto, 'workspacePath', context),
  };
}

function mapQuotaRow(value: unknown, context: string): MemoryQuotaRow {
  const dto = expectRecord(value, context);
  return {
    ...mapQuotaScopeKey(dto, context),
    used: expectNumber(dto, 'used', context),
    limit: expectNumber(dto, 'limit', context),
    headroom: expectNumber(dto, 'headroom', context),
    unreviewedCount: expectNumber(dto, 'unreviewedCount', context),
    archivedCount: expectNumber(dto, 'archivedCount', context),
    oldestUnreviewedAgeDays:
      dto.oldestUnreviewedAgeDays === null
        ? null
        : expectNumber(dto, 'oldestUnreviewedAgeDays', context),
    level: expectEnum(dto, 'level', MEMORY_QUOTA_LEVELS, context),
  };
}

function mapRunSummaryFields(
  dto: Record<string, unknown>,
  context: string,
): MemoryOrganizerRunSummary {
  return {
    id: expectString(dto, 'id', context),
    revision: expectNumber(dto, 'revision', context),
    trigger: expectEnum(dto, 'trigger', MEMORY_ORGANIZER_RUN_TRIGGERS, context),
    status: expectEnum(dto, 'status', MEMORY_ORGANIZER_RUN_STATUSES, context),
    phase: expectEnum(dto, 'phase', MEMORY_ORGANIZER_PHASES, context),
    targetScope: expectEnum(dto, 'targetScope', MEMORY_ORGANIZER_TARGET_SCOPES, context),
    workspacePath: expectNullableString(dto, 'workspacePath', context),
    mode: expectEnum(dto, 'mode', MEMORY_ORGANIZER_MODES, context),
    model: mapModelRef(dto.model, `${context} model`),
    startedAt: expectString(dto, 'startedAt', context),
    completedAt: expectNullableString(dto, 'completedAt', context),
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    inputCount: expectNumber(dto, 'inputCount', context),
    finalCount: expectNumber(dto, 'finalCount', context),
    clusterCount: expectNumber(dto, 'clusterCount', context),
    compressionRatio: expectNumber(dto, 'compressionRatio', context),
    tokenUsage: mapTokenUsage(dto.tokenUsage, `${context} tokenUsage`),
    quotaHeadroomAtStart: expectNumber(dto, 'quotaHeadroomAtStart', context),
    actionCounts: mapActionCounts(dto.actionCounts, `${context} actionCounts`),
    reviewNoteCount: expectNumber(dto, 'reviewNoteCount', context),
    rejectionCount: expectNumber(dto, 'rejectionCount', context),
    appliedDecisionCount: expectNumber(dto, 'appliedDecisionCount', context),
    totalDecisionCount: expectNumber(dto, 'totalDecisionCount', context),
    failureMessage: expectNullableString(dto, 'failureMessage', context),
  };
}

function mapTokenUsage(value: unknown, context: string): MemoryOrganizerTokenUsage {
  const dto = expectRecord(value, context);
  return {
    input: expectNumber(dto, 'input', context),
    output: expectNumber(dto, 'output', context),
    total: expectNumber(dto, 'total', context),
  };
}

function mapActionCounts(value: unknown, context: string): MemoryOrganizerActionCounts {
  const dto = expectRecord(value, context);
  return {
    keep: expectNumber(dto, 'keep', context),
    'merge-into': expectNumber(dto, 'merge-into', context),
    delete: expectNumber(dto, 'delete', context),
    'mark-review': expectNumber(dto, 'mark-review', context),
    'rewrite-hint': expectNumber(dto, 'rewrite-hint', context),
  };
}

function mapEntryRef(value: unknown, context: string): MemoryOrganizerEntryRef {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    slug: expectString(dto, 'slug', context),
    expectedRevision: expectNumber(dto, 'expectedRevision', context),
  };
}

function mapEditableDraft(value: unknown, context: string): MemoryEditableDraft {
  const dto = expectRecord(value, context);
  return {
    description: expectString(dto, 'description', context),
    body: expectString(dto, 'body', context),
    confidence: expectEnum(dto, 'confidence', MEMORY_CONFIDENCE_LEVELS, context),
    sourceQuote: expectNullableString(dto, 'sourceQuote', context),
    reasoning: expectNullableString(dto, 'reasoning', context),
    aliases: expectArray(dto, 'aliases', context).map((alias, index) => {
      if (typeof alias !== 'string') {
        throw invalidDomain(`${context} alias ${index}`, 'must be a string');
      }
      return alias;
    }),
    relations: expectArray(dto, 'relations', context).map((relation, index) =>
      mapRelationDraft(relation, `${context} relation ${index}`),
    ),
  };
}

function mapRelationDraft(value: unknown, context: string): MemoryRelationDraft {
  const dto = expectRecord(value, context);
  return {
    kind: expectEnum(dto, 'kind', MEMORY_RELATION_KINDS, context),
    targetSlug: expectString(dto, 'targetSlug', context),
  };
}

function mapRejectionBucket(value: unknown, context: string): MemoryOrganizerRejectionBucket {
  const dto = expectRecord(value, context);
  return {
    code: expectString(dto, 'code', context),
    label: expectString(dto, 'label', context),
    count: expectNumber(dto, 'count', context),
    details: expectArray(dto, 'details', context).map((detail, index) => {
      if (typeof detail !== 'string') {
        throw invalidDomain(`${context} detail ${index}`, 'must be a string');
      }
      return detail;
    }),
  };
}

function mapDecision(value: unknown, context: string): MemoryOrganizerDecision {
  const dto = expectRecord(value, context);
  const targetRaw = dto.target;
  const target = targetRaw === null ? null : mapEntryRef(targetRaw, `${context} target`);
  const targetDraftRaw = dto.targetDraft;
  const targetDraft =
    targetDraftRaw === null ? null : mapEditableDraft(targetDraftRaw, `${context} targetDraft`);
  return {
    id: expectString(dto, 'id', context),
    action: expectEnum(dto, 'action', MEMORY_ORGANIZER_ACTIONS, context),
    risk: expectEnum(dto, 'risk', MEMORY_ORGANIZER_RISKS, context),
    reason: expectString(dto, 'reason', context),
    affectedSlugs: expectArray(dto, 'affectedSlugs', context).map((slug, index) => {
      if (typeof slug !== 'string') {
        throw invalidDomain(`${context} affectedSlug ${index}`, 'must be a string');
      }
      return slug;
    }),
    sources: expectArray(dto, 'sources', context).map((source, index) =>
      mapEntryRef(source, `${context} source ${index}`),
    ),
    target,
    targetDraft,
    eligible: expectBoolean(dto, 'eligible', context),
    defaultSelected: expectBoolean(dto, 'defaultSelected', context),
    requiresAcknowledgement: expectBoolean(dto, 'requiresAcknowledgement', context),
    acknowledgementText: expectNullableString(dto, 'acknowledgementText', context),
    applyState: expectEnum(dto, 'applyState', MEMORY_ORGANIZER_APPLY_STATES, context),
  };
}
