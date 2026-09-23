import { memoryEditableDraftValidationError, type MemoryEditableDraft } from '../memory';
import { MEMORY_ORGANIZER_MAX_DECISIONS, MEMORY_ORGANIZER_MAX_HISTORY, MEMORY_ORGANIZER_MAX_NOTES, MEMORY_ORGANIZER_SCOPE_LIMIT } from './constraints';
import { canonicalStringArrayError, cloneMemoryOrganizerSettings, cloneMemoryOrganizerSettingsUpdateInput, memoryOrganizerEntryRefValidationError, memoryOrganizerModelRefValidationError, memoryQuotaRowValidationError } from './model';
import { actionCountsValidationError, assertNever, boundedText, canonicalId, canonicalText, cloneMemoryOrganizerApplyInput, cloneMemoryOrganizerDecision, cloneMemoryOrganizerRunInput, cloneMemoryOrganizerRunSummary, cloneMemoryOrganizerSettingsDraft, emptyMemoryOrganizerActionCounts, includes, isRecord, memoryQuotaScopeKeyValidationError, nonNegativeInteger, positiveInteger, quotaScopeKey, tokenUsageValidationError, validTimestamp } from './primitives';
import { MEMORY_ORGANIZER_ACTIONS, MEMORY_ORGANIZER_APPLY_STATES, MEMORY_ORGANIZER_FREQUENCIES, MEMORY_ORGANIZER_HISTORY_FILTERS, MEMORY_ORGANIZER_MODES, MEMORY_ORGANIZER_PHASES, MEMORY_ORGANIZER_RISKS, MEMORY_ORGANIZER_RUN_STATUSES, MEMORY_ORGANIZER_RUN_TRIGGERS, MEMORY_ORGANIZER_TARGET_SCOPES, MEMORY_QUOTA_LEVELS, type MemoryOrganizerActionCounts, type MemoryOrganizerApplyInput, type MemoryOrganizerApplyResult, type MemoryOrganizerDecision, type MemoryOrganizerModelRef, type MemoryOrganizerRunDetail, type MemoryOrganizerRunSummary, type MemoryOrganizerSettings, type MemoryOrganizerSettingsDraft, type MemoryOrganizerSettingsUpdateInput, type MemoryQuotaLevel, type MemoryQuotaRow, type MemoryQuotaScopeKey, type RetriableMemoryOrganizerMutation, type RetriableMemoryOrganizerMutationArgs } from './types';

/**
 * Validation and correspondence: one validator per input, result and snapshot shape, plus the checks that tie a mutation back to its target.
 *
 * Part of the split of the former 1 056-line `domain/memoryOrganizer.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function cloneMemoryOrganizerRunDetail(
  run: MemoryOrganizerRunDetail,
): MemoryOrganizerRunDetail {
  return {
    ...cloneMemoryOrganizerRunSummary(run),
    settings: cloneMemoryOrganizerSettings(run.settings),
    reviewNotes: [...run.reviewNotes],
    rejectionBuckets: run.rejectionBuckets.map((bucket) => ({
      ...bucket,
      details: [...bucket.details],
    })),
    decisions: run.decisions.map(cloneMemoryOrganizerDecision),
  };
}

export function createRetriableMemoryOrganizerMutation(
  ...args: RetriableMemoryOrganizerMutationArgs
): RetriableMemoryOrganizerMutation {
  switch (args[0]) {
    case 'settings-update':
      return { action: args[0], input: cloneMemoryOrganizerSettingsUpdateInput(args[1]) };
    case 'run-now':
      return { action: args[0], input: cloneMemoryOrganizerRunInput(args[1]) };
    case 'apply':
      return { action: args[0], input: cloneMemoryOrganizerApplyInput(args[1]) };
    default:
      return assertNever(args);
  }
}

export function cloneRetriableMemoryOrganizerMutation(
  retry: RetriableMemoryOrganizerMutation,
): RetriableMemoryOrganizerMutation {
  switch (retry.action) {
    case 'settings-update':
      return { action: retry.action, input: cloneMemoryOrganizerSettingsUpdateInput(retry.input) };
    case 'run-now':
      return { action: retry.action, input: cloneMemoryOrganizerRunInput(retry.input) };
    case 'apply':
      return { action: retry.action, input: cloneMemoryOrganizerApplyInput(retry.input) };
    default:
      return assertNever(retry);
  }
}

export function cloneMemoryOrganizerApplyResult(
  result: MemoryOrganizerApplyResult,
): MemoryOrganizerApplyResult {
  return {
    ...result,
    run: cloneMemoryOrganizerRunDetail(result.run),
    appliedDecisionIds: [...result.appliedDecisionIds],
    updatedMemoryIds: [...result.updatedMemoryIds],
    deletedMemoryIds: [...result.deletedMemoryIds],
  };
}

export function createMemoryOrganizerSettingsUpdateInput(
  settings: MemoryOrganizerSettings,
  draft: MemoryOrganizerSettingsDraft,
): MemoryOrganizerSettingsUpdateInput {
  const input = { expectedRevision: settings.revision, draft: cloneMemoryOrganizerSettingsDraft(draft) };
  const error = memoryOrganizerSettingsUpdateInputValidationError(input);
  if (error) throw new Error(error);
  return input;
}

export function createMemoryOrganizerApplyInput(
  run: MemoryOrganizerRunDetail,
  decisionIds: string[],
  acknowledgedDecisionIds: string[],
): MemoryOrganizerApplyInput {
  const input = {
    runId: run.id,
    expectedRunRevision: run.revision,
    expectedCatalogRevision: run.catalogRevision,
    decisionIds: [...decisionIds],
    acknowledgedDecisionIds: [...acknowledgedDecisionIds],
  };
  const error = memoryOrganizerApplyInputValidationError(input);
  if (error) throw new Error(error);
  return input;
}

export function memoryOrganizerSettingsDraftValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory Organizer settings draft must be an object';
  if (typeof value.enabled !== 'boolean') return 'Memory Organizer enabled state must be boolean';
  if (value.model !== null) {
    const modelError = memoryOrganizerModelRefValidationError(value.model);
    if (modelError) return modelError;
  }
  if (!includes(MEMORY_ORGANIZER_FREQUENCIES, value.frequency)) {
    return 'Memory Organizer frequency is invalid';
  }
  if (typeof value.localTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.localTime)) {
    return 'Memory Organizer local time is invalid';
  }
  if (value.frequency === 'weekly') {
    if (!Number.isInteger(value.weekday) || (value.weekday as number) < 0 || (value.weekday as number) > 6) {
      return 'Memory Organizer weekly day is invalid';
    }
  } else if (value.weekday !== null) {
    return 'Memory Organizer weekday is only valid for weekly frequency';
  }
  if (!includes(MEMORY_ORGANIZER_TARGET_SCOPES, value.targetScope)) {
    return 'Memory Organizer target scope is invalid';
  }
  if (!includes(MEMORY_ORGANIZER_MODES, value.mode)) return 'Memory Organizer mode is invalid';
  return null;
}

export function memoryOrganizerSettingsValidationError(value: unknown): string | null {
  const draftError = memoryOrganizerSettingsDraftValidationError(value);
  if (draftError) return draftError;
  if (!isRecord(value) || !positiveInteger(value.revision)) {
    return 'Memory Organizer settings revision must be positive';
  }
  const scheduled = value.enabled === true && value.frequency !== 'none';
  if (scheduled) {
    if (!validTimestamp(value.nextRunAt)) return 'Memory Organizer next run timestamp is invalid';
  } else if (value.nextRunAt !== null) {
    return 'Memory Organizer next run timestamp must be empty';
  }
  return null;
}

export function memoryOrganizerSettingsUpdateInputValidationError(value: unknown): string | null {
  if (!isRecord(value) || !positiveInteger(value.expectedRevision)) {
    return 'Memory Organizer expected settings revision must be positive';
  }
  return memoryOrganizerSettingsDraftValidationError(value.draft);
}

export function memoryQuotaSummaryValidationError(value: unknown): string | null {
  if (!isRecord(value) || !positiveInteger(value.catalogRevision)) {
    return 'Memory quota catalog revision must be positive';
  }
  if (!validTimestamp(value.generatedAt)) return 'Memory quota timestamp is invalid';
  if (!Array.isArray(value.rows) || value.rows.length > MEMORY_ORGANIZER_SCOPE_LIMIT + 1) {
    return 'Memory quota rows must be a bounded array';
  }
  const keys = new Set<string>();
  for (const row of value.rows) {
    const error = memoryQuotaRowValidationError(row);
    if (error) return error;
    const key = quotaScopeKey(row as unknown as MemoryQuotaScopeKey);
    if (keys.has(key)) return 'Memory quota scopes must be unique';
    keys.add(key);
  }
  if (!includes(MEMORY_QUOTA_LEVELS, value.level)) return 'Memory quota level is invalid';
  if (value.tightestScope !== null) {
    const error = memoryQuotaScopeKeyValidationError(value.tightestScope);
    if (error) return error;
    if (!keys.has(quotaScopeKey(value.tightestScope as unknown as MemoryQuotaScopeKey))) {
      return 'Memory quota tightest scope must identify a row';
    }
  } else if (value.rows.length > 0) {
    return 'Memory quota tightest scope is required';
  }
  const rows = value.rows as unknown as MemoryQuotaRow[];
  const expectedLevel = rows.reduce<MemoryQuotaLevel>((level, row) => (
    MEMORY_QUOTA_LEVELS.indexOf(row.level) > MEMORY_QUOTA_LEVELS.indexOf(level) ? row.level : level
  ), 'normal');
  if (value.level !== expectedLevel) return 'Memory quota aggregate level is inconsistent';
  return null;
}

export function memoryOrganizerDecisionValidationError(value: unknown): string | null {
  if (!isRecord(value) || !canonicalId(value.id)) return 'Memory Organizer decision ID is invalid';
  if (!includes(MEMORY_ORGANIZER_ACTIONS, value.action)) return 'Memory Organizer decision action is invalid';
  if (!includes(MEMORY_ORGANIZER_RISKS, value.risk)) return 'Memory Organizer decision risk is invalid';
  if (!boundedText(value.reason)) return 'Memory Organizer decision reason is invalid';
  const affectedError = canonicalStringArrayError(value.affectedSlugs, MEMORY_ORGANIZER_MAX_DECISIONS, false);
  if (affectedError) return `Memory Organizer affected slugs ${affectedError}`;
  if (!Array.isArray(value.sources) || value.sources.length > MEMORY_ORGANIZER_MAX_DECISIONS) {
    return 'Memory Organizer decision sources must be a bounded array';
  }
  for (const source of value.sources) {
    const error = memoryOrganizerEntryRefValidationError(source);
    if (error) return error;
  }
  if (value.target !== null) {
    const targetError = memoryOrganizerEntryRefValidationError(value.target);
    if (targetError) return targetError;
  }
  if (value.targetDraft !== null) {
    const draftError = memoryEditableDraftValidationError(value.targetDraft as MemoryEditableDraft);
    if (draftError) return draftError;
  }
  if (typeof value.eligible !== 'boolean'
    || typeof value.defaultSelected !== 'boolean'
    || typeof value.requiresAcknowledgement !== 'boolean') {
    return 'Memory Organizer decision gate flags are invalid';
  }
  if (value.defaultSelected && !value.eligible) return 'Ineligible Memory Organizer decision cannot be selected';
  if (value.acknowledgementText !== null && !boundedText(value.acknowledgementText)) {
    return 'Memory Organizer acknowledgement is invalid';
  }
  if (value.requiresAcknowledgement && value.acknowledgementText === null) {
    return 'Memory Organizer acknowledgement text is required';
  }
  if (!includes(MEMORY_ORGANIZER_APPLY_STATES, value.applyState)) {
    return 'Memory Organizer apply state is invalid';
  }
  if (!value.eligible && value.applyState === 'pending') {
    return 'Ineligible Memory Organizer decision cannot be pending apply';
  }
  if (value.action === 'merge-into' && (value.target === null || value.targetDraft === null)) {
    return 'Memory Organizer merge decision requires a target and draft';
  }
  if (value.action !== 'merge-into' && value.targetDraft !== null) {
    return 'Only Memory Organizer merge decisions may carry a target draft';
  }
  return null;
}

export function memoryOrganizerRunSummaryValidationError(value: unknown): string | null {
  if (!isRecord(value) || !canonicalId(value.id) || !positiveInteger(value.revision)) {
    return 'Memory Organizer run identity is invalid';
  }
  if (!includes(MEMORY_ORGANIZER_RUN_TRIGGERS, value.trigger)
    || !includes(MEMORY_ORGANIZER_RUN_STATUSES, value.status)
    || !includes(MEMORY_ORGANIZER_PHASES, value.phase)
    || !includes(MEMORY_ORGANIZER_TARGET_SCOPES, value.targetScope)
    || !includes(MEMORY_ORGANIZER_MODES, value.mode)) {
    return 'Memory Organizer run metadata is invalid';
  }
  if (value.workspacePath !== null && !canonicalText(value.workspacePath)) {
    return 'Memory Organizer run workspace is invalid';
  }
  const modelError = memoryOrganizerModelRefValidationError(value.model);
  if (modelError) return modelError;
  if (!validTimestamp(value.startedAt)
    || (value.completedAt !== null && !validTimestamp(value.completedAt))) {
    return 'Memory Organizer run timestamps are invalid';
  }
  if (value.status === 'running' && value.completedAt !== null) {
    return 'Running Memory Organizer run cannot be complete';
  }
  if (value.status !== 'running' && value.completedAt === null) {
    return 'Finished Memory Organizer run must have a completion time';
  }
  if (!positiveInteger(value.catalogRevision)) return 'Memory Organizer catalog revision is invalid';
  for (const field of [
    value.inputCount,
    value.finalCount,
    value.clusterCount,
    value.quotaHeadroomAtStart,
    value.reviewNoteCount,
    value.rejectionCount,
    value.appliedDecisionCount,
    value.totalDecisionCount,
  ]) {
    if (!nonNegativeInteger(field)) return 'Memory Organizer run counts are invalid';
  }
  if (typeof value.compressionRatio !== 'number'
    || !Number.isFinite(value.compressionRatio)
    || value.compressionRatio < 0
    || value.compressionRatio > 1) {
    return 'Memory Organizer compression ratio is invalid';
  }
  const tokenError = tokenUsageValidationError(value.tokenUsage);
  if (tokenError) return tokenError;
  const countsError = actionCountsValidationError(value.actionCounts);
  if (countsError) return countsError;
  if (value.failureMessage !== null && !boundedText(value.failureMessage)) {
    return 'Memory Organizer failure message is invalid';
  }
  if (value.status === 'failed' && value.failureMessage === null) {
    return 'Failed Memory Organizer run requires a failure message';
  }
  return null;
}

export function memoryOrganizerRunDetailValidationError(value: unknown): string | null {
  const summaryError = memoryOrganizerRunSummaryValidationError(value);
  if (summaryError) return summaryError;
  if (!isRecord(value)) return 'Memory Organizer run detail must be an object';
  const settingsError = memoryOrganizerSettingsValidationError(value.settings);
  if (settingsError) return settingsError;
  const notesError = canonicalStringArrayError(value.reviewNotes, MEMORY_ORGANIZER_MAX_NOTES, true);
  if (notesError) return `Memory Organizer review notes ${notesError}`;
  if (!Array.isArray(value.rejectionBuckets) || value.rejectionBuckets.length > MEMORY_ORGANIZER_MAX_NOTES) {
    return 'Memory Organizer rejection buckets must be a bounded array';
  }
  let rejectionCount = 0;
  for (const bucket of value.rejectionBuckets) {
    const error = rejectionBucketValidationError(bucket);
    if (error) return error;
    rejectionCount += (bucket as { count: number }).count;
  }
  if (!Array.isArray(value.decisions) || value.decisions.length > MEMORY_ORGANIZER_MAX_DECISIONS) {
    return 'Memory Organizer decisions must be a bounded array';
  }
  const decisionIds = new Set<string>();
  const actionCounts = emptyMemoryOrganizerActionCounts();
  let appliedCount = 0;
  for (const decision of value.decisions) {
    const error = memoryOrganizerDecisionValidationError(decision);
    if (error) return error;
    const typed = decision as unknown as MemoryOrganizerDecision;
    if (decisionIds.has(typed.id)) return 'Memory Organizer decision IDs must be unique';
    decisionIds.add(typed.id);
    actionCounts[typed.action] += 1;
    if (typed.applyState === 'applied') appliedCount += 1;
  }
  if (value.reviewNoteCount !== (value.reviewNotes as unknown[]).length
    || value.rejectionCount !== rejectionCount
    || value.totalDecisionCount !== (value.decisions as unknown[]).length
    || value.appliedDecisionCount !== appliedCount
    || MEMORY_ORGANIZER_ACTIONS.some((action) => (
      (value.actionCounts as MemoryOrganizerActionCounts)[action] !== actionCounts[action]
    ))) {
    return 'Memory Organizer report metrics are inconsistent';
  }
  return null;
}

export function memoryOrganizerHistorySnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value) || !positiveInteger(value.revision)
    || !includes(MEMORY_ORGANIZER_HISTORY_FILTERS, value.statusFilter)) {
    return 'Memory Organizer history snapshot metadata is invalid';
  }
  if (!Array.isArray(value.runs) || value.runs.length > MEMORY_ORGANIZER_MAX_HISTORY) {
    return 'Memory Organizer history must be a bounded array';
  }
  const ids = new Set<string>();
  for (const run of value.runs) {
    const error = memoryOrganizerRunSummaryValidationError(run);
    if (error) return error;
    const typed = run as unknown as MemoryOrganizerRunSummary;
    if (ids.has(typed.id)) return 'Memory Organizer history run IDs must be unique';
    ids.add(typed.id);
    if (value.statusFilter !== 'all' && typed.status !== value.statusFilter) {
      return 'Memory Organizer history contains a run outside its filter';
    }
  }
  return null;
}

export function memoryOrganizerApplyInputValidationError(value: unknown): string | null {
  if (!isRecord(value) || !canonicalId(value.runId)
    || !positiveInteger(value.expectedRunRevision)
    || !positiveInteger(value.expectedCatalogRevision)) {
    return 'Memory Organizer apply revision metadata is invalid';
  }
  const decisionsError = canonicalStringArrayError(value.decisionIds, MEMORY_ORGANIZER_MAX_DECISIONS, false);
  if (decisionsError) return `Memory Organizer selected decisions ${decisionsError}`;
  const acknowledgementsError = canonicalStringArrayError(
    value.acknowledgedDecisionIds,
    MEMORY_ORGANIZER_MAX_DECISIONS,
    true,
  );
  if (acknowledgementsError) return `Memory Organizer acknowledgements ${acknowledgementsError}`;
  const selected = new Set(value.decisionIds as string[]);
  if ((value.acknowledgedDecisionIds as string[]).some((id) => !selected.has(id))) {
    return 'Memory Organizer acknowledgement must identify a selected decision';
  }
  return null;
}

export function memoryOrganizerApplyResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory Organizer apply result must be an object';
  const runError = memoryOrganizerRunDetailValidationError(value.run);
  if (runError) return runError;
  if (!positiveInteger(value.catalogRevision)) return 'Memory Organizer apply catalog revision is invalid';
  for (const [label, ids] of [
    ['applied decisions', value.appliedDecisionIds],
    ['updated Memory IDs', value.updatedMemoryIds],
    ['deleted Memory IDs', value.deletedMemoryIds],
  ] as const) {
    const error = canonicalStringArrayError(ids, MEMORY_ORGANIZER_MAX_DECISIONS, true);
    if (error) return `Memory Organizer ${label} ${error}`;
  }
  return null;
}

export function memoryOrganizerHistoryClearResultValidationError(value: unknown): string | null {
  if (!isRecord(value) || !positiveInteger(value.historyRevision)
    || !nonNegativeInteger(value.retainedActiveCount)) {
    return 'Memory Organizer history clear result is invalid';
  }
  const idsError = canonicalStringArrayError(value.removedRunIds, MEMORY_ORGANIZER_MAX_HISTORY, true);
  return idsError ? `Memory Organizer removed run IDs ${idsError}` : null;
}

export function memoryOrganizerModelCatalogValidationError(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > 100) {
    return 'Memory Organizer Model catalog must be a bounded array';
  }
  const ids = new Set<string>();
  for (const model of value) {
    const error = memoryOrganizerModelRefValidationError(model);
    if (error) return error;
    const typed = model as MemoryOrganizerModelRef;
    if (ids.has(typed.id)) return 'Memory Organizer Model IDs must be unique';
    ids.add(typed.id);
  }
  return null;
}

export function rejectionBucketValidationError(value: unknown): string | null {
  if (!isRecord(value) || !canonicalId(value.code) || !boundedText(value.label)
    || !nonNegativeInteger(value.count)) {
    return 'Memory Organizer rejection bucket is invalid';
  }
  const detailsError = canonicalStringArrayError(value.details, MEMORY_ORGANIZER_MAX_NOTES, true);
  if (detailsError) return `Memory Organizer rejection details ${detailsError}`;
  return value.count === (value.details as unknown[]).length
    ? null
    : 'Memory Organizer rejection count is inconsistent';
}
