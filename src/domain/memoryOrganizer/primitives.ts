import { cloneMemoryEditableDraft } from '../memory';
import type { ProviderModelSettingsSnapshot } from '../providerModelSettings';
import { MEMORY_ORGANIZER_ID_MAX_LENGTH, MEMORY_ORGANIZER_TEXT_MAX_LENGTH } from './constraints';
import { MEMORY_ORGANIZER_ACTIONS, MEMORY_ORGANIZER_HISTORY_FILTERS, type MemoryOrganizerActionCounts, type MemoryOrganizerApplyInput, type MemoryOrganizerApplyResult, type MemoryOrganizerDecision, type MemoryOrganizerEntryRef, type MemoryOrganizerHistoryClearResult, type MemoryOrganizerHistoryFilter, type MemoryOrganizerHistoryInput, type MemoryOrganizerHistorySnapshot, type MemoryOrganizerModelRef, type MemoryOrganizerRunDetail, type MemoryOrganizerRunInput, type MemoryOrganizerRunSummary, type MemoryOrganizerSettingsDraft, type MemoryQuotaLevel, type MemoryQuotaRow, type MemoryQuotaScopeKey, type MemoryQuotaSummary } from './types';

/**
 * The leaf layer: the private guards and canonicalizers every validator is built from.
 *
 * Part of the split of the former 1 056-line `domain/memoryOrganizer.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function cloneMemoryOrganizerModelRef(model: MemoryOrganizerModelRef): MemoryOrganizerModelRef {
  return { ...model };
}

export function cloneMemoryOrganizerModelCatalog(
  models: MemoryOrganizerModelRef[],
): MemoryOrganizerModelRef[] {
  return models.map(cloneMemoryOrganizerModelRef);
}

export function projectMemoryOrganizerModelCatalog(
  snapshot: ProviderModelSettingsSnapshot,
): MemoryOrganizerModelRef[] {
  return snapshot.providers.flatMap((provider) => provider.models
    .filter((model) => model.enabled)
    .map(({ id, providerId, label }) => ({ id, providerId, label })));
}

export function cloneMemoryOrganizerSettingsDraft(
  draft: MemoryOrganizerSettingsDraft,
): MemoryOrganizerSettingsDraft {
  return {
    enabled: draft.enabled,
    model: draft.model ? cloneMemoryOrganizerModelRef(draft.model) : null,
    frequency: draft.frequency,
    localTime: draft.localTime,
    weekday: draft.weekday,
    targetScope: draft.targetScope,
    mode: draft.mode,
  };
}

export function cloneMemoryQuotaScopeKey(key: MemoryQuotaScopeKey): MemoryQuotaScopeKey {
  return { ...key };
}

export function cloneMemoryQuotaRow(row: MemoryQuotaRow): MemoryQuotaRow {
  return { ...row };
}

export function cloneMemoryQuotaSummary(summary: MemoryQuotaSummary): MemoryQuotaSummary {
  return {
    ...summary,
    rows: summary.rows.map(cloneMemoryQuotaRow),
    tightestScope: summary.tightestScope ? cloneMemoryQuotaScopeKey(summary.tightestScope) : null,
  };
}

export function cloneMemoryOrganizerEntryRef(entry: MemoryOrganizerEntryRef): MemoryOrganizerEntryRef {
  return { ...entry };
}

export function cloneMemoryOrganizerDecision(
  decision: MemoryOrganizerDecision,
): MemoryOrganizerDecision {
  return {
    ...decision,
    affectedSlugs: [...decision.affectedSlugs],
    sources: decision.sources.map(cloneMemoryOrganizerEntryRef),
    target: decision.target ? cloneMemoryOrganizerEntryRef(decision.target) : null,
    targetDraft: decision.targetDraft ? cloneMemoryEditableDraft(decision.targetDraft) : null,
  };
}

export function cloneMemoryOrganizerRunSummary(
  run: MemoryOrganizerRunSummary,
): MemoryOrganizerRunSummary {
  return {
    ...run,
    model: cloneMemoryOrganizerModelRef(run.model),
    tokenUsage: { ...run.tokenUsage },
    actionCounts: { ...run.actionCounts },
  };
}

/**
 * Projects a run *detail* onto the summary shape the history route promises.
 *
 * `MemoryOrganizerRunDetail extends MemoryOrganizerRunSummary`, so TypeScript
 * accepts a detail wherever a summary is expected and a spread clone happily
 * carries the detail-only keys (`settings`, `reviewNotes`, `rejectionBuckets`,
 * `decisions`) into the history snapshot. The Tauri route returns exactly the
 * summary fields, so leaking them here made the browser build serve a shape the
 * desktop build does not - the divergence `contractRoundTripParity.test.ts`
 * exists to catch.
 *
 * The fields are listed explicitly rather than deleted from a spread, which keeps
 * this failing safe: a newly added summary field that is forgotten here is
 * rejected by the snapshot validator instead of silently disappearing.
 */
export function projectMemoryOrganizerRunSummary(
  detail: MemoryOrganizerRunDetail,
): MemoryOrganizerRunSummary {
  return {
    id: detail.id,
    revision: detail.revision,
    trigger: detail.trigger,
    status: detail.status,
    phase: detail.phase,
    targetScope: detail.targetScope,
    workspacePath: detail.workspacePath,
    mode: detail.mode,
    model: cloneMemoryOrganizerModelRef(detail.model),
    startedAt: detail.startedAt,
    completedAt: detail.completedAt,
    catalogRevision: detail.catalogRevision,
    inputCount: detail.inputCount,
    finalCount: detail.finalCount,
    clusterCount: detail.clusterCount,
    compressionRatio: detail.compressionRatio,
    tokenUsage: { ...detail.tokenUsage },
    quotaHeadroomAtStart: detail.quotaHeadroomAtStart,
    actionCounts: { ...detail.actionCounts },
    reviewNoteCount: detail.reviewNoteCount,
    rejectionCount: detail.rejectionCount,
    appliedDecisionCount: detail.appliedDecisionCount,
    totalDecisionCount: detail.totalDecisionCount,
    failureMessage: detail.failureMessage,
  };
}

export function cloneMemoryOrganizerHistoryInput(
  input: MemoryOrganizerHistoryInput,
): MemoryOrganizerHistoryInput {
  return { ...input };
}

export function cloneMemoryOrganizerRunInput(input: MemoryOrganizerRunInput): MemoryOrganizerRunInput {
  return { ...input };
}

export function cloneMemoryOrganizerApplyInput(
  input: MemoryOrganizerApplyInput,
): MemoryOrganizerApplyInput {
  return {
    ...input,
    decisionIds: [...input.decisionIds],
    acknowledgedDecisionIds: [...input.acknowledgedDecisionIds],
  };
}

export function cloneMemoryOrganizerHistoryClearResult(
  result: MemoryOrganizerHistoryClearResult,
): MemoryOrganizerHistoryClearResult {
  return { ...result, removedRunIds: [...result.removedRunIds] };
}

export function memoryQuotaLevel(headroom: number): MemoryQuotaLevel {
  if (!Number.isInteger(headroom)) throw new Error('Memory quota headroom must be an integer');
  if (headroom <= 5) return 'exhausted';
  if (headroom <= 20) return 'critical';
  if (headroom <= 50) return 'degraded';
  if (headroom <= 100) return 'notice';
  return 'normal';
}

export function calculateMemoryOrganizerNextRun(
  draft: MemoryOrganizerSettingsDraft,
  now: string,
): string | null {
  if (!draft.enabled || draft.frequency === 'none') return null;
  const nowTime = Date.parse(now);
  if (Number.isNaN(nowTime)) throw new Error('Memory Organizer current time is invalid');
  const [hourText, minuteText] = draft.localTime.split(':');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const candidate = new Date(nowTime);
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCHours(hour, minute, 0, 0);
  if (draft.frequency === 'daily') {
    if (candidate.getTime() <= nowTime) candidate.setUTCDate(candidate.getUTCDate() + 1);
    return candidate.toISOString();
  }
  const weekday = draft.weekday ?? 0;
  let days = (weekday - candidate.getUTCDay() + 7) % 7;
  if (days === 0 && candidate.getTime() <= nowTime) days = 7;
  candidate.setUTCDate(candidate.getUTCDate() + days);
  return candidate.toISOString();
}

export function createMemoryOrganizerHistoryInput(
  statusFilter: MemoryOrganizerHistoryFilter = 'all',
): MemoryOrganizerHistoryInput {
  return { statusFilter };
}

export function memoryOrganizerHistoryInputValidationError(value: unknown): string | null {
  return isRecord(value) && includes(MEMORY_ORGANIZER_HISTORY_FILTERS, value.statusFilter)
    ? null
    : 'Memory Organizer history filter is invalid';
}

export function memoryOrganizerRunInputValidationError(value: unknown): string | null {
  if (!isRecord(value) || !positiveInteger(value.expectedSettingsRevision)) {
    return 'Memory Organizer run expected settings revision is invalid';
  }
  return value.workspacePath === null || canonicalText(value.workspacePath)
    ? null
    : 'Memory Organizer run workspace is invalid';
}

export function memoryOrganizerHistoryClearInputValidationError(value: unknown): string | null {
  return isRecord(value) && positiveInteger(value.expectedHistoryRevision)
    ? null
    : 'Memory Organizer history expected revision is invalid';
}

export function memoryOrganizerClearMemoryInputValidationError(value: unknown): string | null {
  return isRecord(value) && positiveInteger(value.expectedCatalogRevision)
    ? null
    : 'Memory clear expected catalog revision is invalid';
}

export function memoryOrganizerClearMemoryResultValidationError(value: unknown): string | null {
  return isRecord(value)
    && positiveInteger(value.catalogRevision)
    && nonNegativeInteger(value.deletedCount)
    && nonNegativeInteger(value.invalidatedDecisionCount)
    ? null
    : 'Memory clear result is invalid';
}

export function memoryOrganizerHistoryCorrespondenceError(
  input: MemoryOrganizerHistoryInput,
  result: MemoryOrganizerHistorySnapshot,
): string | null {
  return input.statusFilter === result.statusFilter
    ? null
    : 'Memory Organizer history result does not match its filter';
}

export function memoryOrganizerApplyCorrespondenceError(
  input: MemoryOrganizerApplyInput,
  result: MemoryOrganizerApplyResult,
): string | null {
  if (result.run.id !== input.runId) return 'Memory Organizer apply returned another run';
  if (result.appliedDecisionIds.length !== input.decisionIds.length
    || result.appliedDecisionIds.some((id) => !input.decisionIds.includes(id))) {
    return 'Memory Organizer apply returned different decisions';
  }
  return null;
}

export function emptyMemoryOrganizerActionCounts(): MemoryOrganizerActionCounts {
  return {
    keep: 0,
    'merge-into': 0,
    delete: 0,
    'mark-review': 0,
    'rewrite-hint': 0,
  };
}

export function memoryQuotaScopeKeyValidationError(value: unknown): string | null {
  if (!isRecord(value) || (value.scope !== 'global' && value.scope !== 'project')) {
    return 'Memory quota scope is invalid';
  }
  if (value.scope === 'global' && value.workspacePath !== null) {
    return 'Global Memory quota cannot have a workspace';
  }
  if (value.scope === 'project' && !canonicalText(value.workspacePath)) {
    return 'Project Memory quota requires a workspace';
  }
  return null;
}

export function tokenUsageValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || !nonNegativeInteger(value.input)
    || !nonNegativeInteger(value.output)
    || !nonNegativeInteger(value.total)
    || value.total !== (value.input as number) + (value.output as number)) {
    return 'Memory Organizer token usage is invalid';
  }
  return null;
}

export function actionCountsValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory Organizer action counts are invalid';
  return MEMORY_ORGANIZER_ACTIONS.every((action) => nonNegativeInteger(value[action]))
    ? null
    : 'Memory Organizer action counts are invalid';
}

export function quotaScopeKey(value: MemoryQuotaScopeKey): string {
  return `${value.scope}:${value.workspacePath ?? ''}`;
}

export function canonicalId(value: unknown): value is string {
  return canonicalText(value)
    && value.length <= MEMORY_ORGANIZER_ID_MAX_LENGTH
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value);
}

export function boundedText(value: unknown): value is string {
  return canonicalText(value) && value.length <= MEMORY_ORGANIZER_TEXT_MAX_LENGTH;
}

export function canonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

export function positiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

export function nonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

export function validTimestamp(value: unknown): value is string {
  return canonicalText(value) && !Number.isNaN(Date.parse(value));
}

export function includes<const T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled Memory Organizer value: ${String(value)}`);
}
