import type { MemoryEditableDraft, MemoryScope } from './memory';
import { cloneMemoryEditableDraft, memoryEditableDraftValidationError } from './memory';
import type { ProviderModelSettingsSnapshot } from './providerModelSettings';

export const MEMORY_ORGANIZER_FREQUENCIES = ['none', 'daily', 'weekly'] as const;
export type MemoryOrganizerFrequency = (typeof MEMORY_ORGANIZER_FREQUENCIES)[number];

export const MEMORY_ORGANIZER_TARGET_SCOPES = [
  'all',
  'global',
  'projects',
  'current-project',
] as const;
export type MemoryOrganizerTargetScope = (typeof MEMORY_ORGANIZER_TARGET_SCOPES)[number];

export const MEMORY_ORGANIZER_MODES = ['conservative', 'standard', 'aggressive'] as const;
export type MemoryOrganizerMode = (typeof MEMORY_ORGANIZER_MODES)[number];

export const MEMORY_ORGANIZER_RUN_TRIGGERS = ['manual', 'scheduled'] as const;
export type MemoryOrganizerRunTrigger = (typeof MEMORY_ORGANIZER_RUN_TRIGGERS)[number];

export const MEMORY_ORGANIZER_RUN_STATUSES = ['running', 'completed', 'failed'] as const;
export type MemoryOrganizerRunStatus = (typeof MEMORY_ORGANIZER_RUN_STATUSES)[number];

export const MEMORY_ORGANIZER_HISTORY_FILTERS = ['all', ...MEMORY_ORGANIZER_RUN_STATUSES] as const;
export type MemoryOrganizerHistoryFilter = (typeof MEMORY_ORGANIZER_HISTORY_FILTERS)[number];

export const MEMORY_ORGANIZER_PHASES = [
  'scan',
  'cluster',
  'plan',
  'gate',
  'apply',
  'completed',
  'failed',
] as const;
export type MemoryOrganizerPhase = (typeof MEMORY_ORGANIZER_PHASES)[number];

export const MEMORY_ORGANIZER_ACTIONS = [
  'keep',
  'merge-into',
  'delete',
  'mark-review',
  'rewrite-hint',
] as const;
export type MemoryOrganizerAction = (typeof MEMORY_ORGANIZER_ACTIONS)[number];

export const MEMORY_ORGANIZER_RISKS = ['low', 'medium', 'high', 'protected'] as const;
export type MemoryOrganizerRisk = (typeof MEMORY_ORGANIZER_RISKS)[number];

export const MEMORY_ORGANIZER_APPLY_STATES = [
  'pending',
  'applied',
  'invalidated',
  'not-applicable',
] as const;
export type MemoryOrganizerApplyState = (typeof MEMORY_ORGANIZER_APPLY_STATES)[number];

export const MEMORY_QUOTA_LEVELS = [
  'normal',
  'notice',
  'degraded',
  'critical',
  'exhausted',
] as const;
export type MemoryQuotaLevel = (typeof MEMORY_QUOTA_LEVELS)[number];

export const MEMORY_ORGANIZER_SCOPE_LIMIT = 500;
export const MEMORY_ORGANIZER_MAX_HISTORY = 40;
export const MEMORY_ORGANIZER_MAX_DECISIONS = 40;
export const MEMORY_ORGANIZER_MAX_NOTES = 20;
export const MEMORY_ORGANIZER_TEXT_MAX_LENGTH = 1_000;
export const MEMORY_ORGANIZER_ID_MAX_LENGTH = 128;

export interface MemoryOrganizerModelRef {
  id: string;
  providerId: string;
  label: string;
}

export interface MemoryOrganizerSettingsDraft {
  enabled: boolean;
  model: MemoryOrganizerModelRef | null;
  frequency: MemoryOrganizerFrequency;
  localTime: string;
  weekday: number | null;
  targetScope: MemoryOrganizerTargetScope;
  mode: MemoryOrganizerMode;
}

export interface MemoryOrganizerSettings extends MemoryOrganizerSettingsDraft {
  revision: number;
  nextRunAt: string | null;
}

export interface MemoryOrganizerSettingsUpdateInput {
  expectedRevision: number;
  draft: MemoryOrganizerSettingsDraft;
}

export interface MemoryQuotaScopeKey {
  scope: MemoryScope;
  workspacePath: string | null;
}

export interface MemoryQuotaRow extends MemoryQuotaScopeKey {
  used: number;
  limit: number;
  headroom: number;
  unreviewedCount: number;
  archivedCount: number;
  oldestUnreviewedAgeDays: number | null;
  level: MemoryQuotaLevel;
}

export interface MemoryQuotaSummary {
  catalogRevision: number;
  generatedAt: string;
  rows: MemoryQuotaRow[];
  tightestScope: MemoryQuotaScopeKey | null;
  level: MemoryQuotaLevel;
}

export interface MemoryQuotaReadInput {
  workspacePath: string | null;
}

export interface MemoryOrganizerEntryRef {
  id: string;
  slug: string;
  expectedRevision: number;
}

export interface MemoryOrganizerDecision {
  id: string;
  action: MemoryOrganizerAction;
  risk: MemoryOrganizerRisk;
  reason: string;
  affectedSlugs: string[];
  sources: MemoryOrganizerEntryRef[];
  target: MemoryOrganizerEntryRef | null;
  targetDraft: MemoryEditableDraft | null;
  eligible: boolean;
  defaultSelected: boolean;
  requiresAcknowledgement: boolean;
  acknowledgementText: string | null;
  applyState: MemoryOrganizerApplyState;
}

export type MemoryOrganizerActionCounts = Record<MemoryOrganizerAction, number>;

export interface MemoryOrganizerTokenUsage {
  input: number;
  output: number;
  total: number;
}

export interface MemoryOrganizerRejectionBucket {
  code: string;
  label: string;
  count: number;
  details: string[];
}

export interface MemoryOrganizerRunSummary {
  id: string;
  revision: number;
  trigger: MemoryOrganizerRunTrigger;
  status: MemoryOrganizerRunStatus;
  phase: MemoryOrganizerPhase;
  targetScope: MemoryOrganizerTargetScope;
  workspacePath: string | null;
  mode: MemoryOrganizerMode;
  model: MemoryOrganizerModelRef;
  startedAt: string;
  completedAt: string | null;
  catalogRevision: number;
  inputCount: number;
  finalCount: number;
  clusterCount: number;
  compressionRatio: number;
  tokenUsage: MemoryOrganizerTokenUsage;
  quotaHeadroomAtStart: number;
  actionCounts: MemoryOrganizerActionCounts;
  reviewNoteCount: number;
  rejectionCount: number;
  appliedDecisionCount: number;
  totalDecisionCount: number;
  failureMessage: string | null;
}

export interface MemoryOrganizerRunDetail extends MemoryOrganizerRunSummary {
  settings: MemoryOrganizerSettings;
  reviewNotes: string[];
  rejectionBuckets: MemoryOrganizerRejectionBucket[];
  decisions: MemoryOrganizerDecision[];
}

export interface MemoryOrganizerHistoryInput {
  statusFilter: MemoryOrganizerHistoryFilter;
}

export interface MemoryOrganizerHistorySnapshot {
  revision: number;
  statusFilter: MemoryOrganizerHistoryFilter;
  runs: MemoryOrganizerRunSummary[];
}

export interface MemoryOrganizerRunReadInput {
  runId: string;
}

export interface MemoryOrganizerRunInput {
  expectedSettingsRevision: number;
  workspacePath: string | null;
}

export interface MemoryOrganizerApplyInput {
  runId: string;
  expectedRunRevision: number;
  expectedCatalogRevision: number;
  decisionIds: string[];
  acknowledgedDecisionIds: string[];
}

export type RetriableMemoryOrganizerMutation =
  | { action: 'settings-update'; input: MemoryOrganizerSettingsUpdateInput }
  | { action: 'run-now'; input: MemoryOrganizerRunInput }
  | { action: 'apply'; input: MemoryOrganizerApplyInput };

type RetriableMemoryOrganizerMutationArgs =
  | [action: 'settings-update', input: MemoryOrganizerSettingsUpdateInput]
  | [action: 'run-now', input: MemoryOrganizerRunInput]
  | [action: 'apply', input: MemoryOrganizerApplyInput];

export interface MemoryOrganizerApplyResult {
  run: MemoryOrganizerRunDetail;
  catalogRevision: number;
  appliedDecisionIds: string[];
  updatedMemoryIds: string[];
  deletedMemoryIds: string[];
}

export interface MemoryOrganizerHistoryClearInput {
  expectedHistoryRevision: number;
}

export interface MemoryOrganizerHistoryClearResult {
  historyRevision: number;
  removedRunIds: string[];
  retainedActiveCount: number;
}

export interface MemoryOrganizerClearMemoryInput {
  expectedCatalogRevision: number;
}

export interface MemoryOrganizerClearMemoryResult {
  catalogRevision: number;
  deletedCount: number;
  invalidatedDecisionCount: number;
}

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
  return snapshot.providers.flatMap((provider) => (
    provider.enabled
      ? provider.models
        .filter((model) => model.enabled)
        .map(({ id, providerId, label }) => ({ id, providerId, label }))
      : []
  ));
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

export function cloneMemoryOrganizerSettings(settings: MemoryOrganizerSettings): MemoryOrganizerSettings {
  return {
    ...cloneMemoryOrganizerSettingsDraft(settings),
    revision: settings.revision,
    nextRunAt: settings.nextRunAt,
  };
}

export function cloneMemoryOrganizerSettingsUpdateInput(
  input: MemoryOrganizerSettingsUpdateInput,
): MemoryOrganizerSettingsUpdateInput {
  return { expectedRevision: input.expectedRevision, draft: cloneMemoryOrganizerSettingsDraft(input.draft) };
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

export function cloneMemoryOrganizerHistoryInput(
  input: MemoryOrganizerHistoryInput,
): MemoryOrganizerHistoryInput {
  return { ...input };
}

export function cloneMemoryOrganizerHistorySnapshot(
  snapshot: MemoryOrganizerHistorySnapshot,
): MemoryOrganizerHistorySnapshot {
  return { ...snapshot, runs: snapshot.runs.map(cloneMemoryOrganizerRunSummary) };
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

export function createMemoryOrganizerSettingsUpdateInput(
  settings: MemoryOrganizerSettings,
  draft: MemoryOrganizerSettingsDraft,
): MemoryOrganizerSettingsUpdateInput {
  const input = { expectedRevision: settings.revision, draft: cloneMemoryOrganizerSettingsDraft(draft) };
  const error = memoryOrganizerSettingsUpdateInputValidationError(input);
  if (error) throw new Error(error);
  return input;
}

export function createMemoryOrganizerHistoryInput(
  statusFilter: MemoryOrganizerHistoryFilter = 'all',
): MemoryOrganizerHistoryInput {
  return { statusFilter };
}

export function createMemoryOrganizerRunInput(
  settings: MemoryOrganizerSettings,
  workspacePath: string | null,
): MemoryOrganizerRunInput {
  const input = { expectedSettingsRevision: settings.revision, workspacePath };
  const error = memoryOrganizerRunInputValidationError(input);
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

export function memoryOrganizerHistoryInputValidationError(value: unknown): string | null {
  return isRecord(value) && includes(MEMORY_ORGANIZER_HISTORY_FILTERS, value.statusFilter)
    ? null
    : 'Memory Organizer history filter is invalid';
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

export function memoryOrganizerRunReadInputValidationError(value: unknown): string | null {
  return isRecord(value) && canonicalId(value.runId)
    ? null
    : 'Memory Organizer run read input is invalid';
}

export function memoryOrganizerRunInputValidationError(value: unknown): string | null {
  if (!isRecord(value) || !positiveInteger(value.expectedSettingsRevision)) {
    return 'Memory Organizer run expected settings revision is invalid';
  }
  return value.workspacePath === null || canonicalText(value.workspacePath)
    ? null
    : 'Memory Organizer run workspace is invalid';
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

export function memoryOrganizerHistoryClearInputValidationError(value: unknown): string | null {
  return isRecord(value) && positiveInteger(value.expectedHistoryRevision)
    ? null
    : 'Memory Organizer history expected revision is invalid';
}

export function memoryOrganizerHistoryClearResultValidationError(value: unknown): string | null {
  if (!isRecord(value) || !positiveInteger(value.historyRevision)
    || !nonNegativeInteger(value.retainedActiveCount)) {
    return 'Memory Organizer history clear result is invalid';
  }
  const idsError = canonicalStringArrayError(value.removedRunIds, MEMORY_ORGANIZER_MAX_HISTORY, true);
  return idsError ? `Memory Organizer removed run IDs ${idsError}` : null;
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

export function memoryOrganizerSettingsUpdateCorrespondenceError(
  input: MemoryOrganizerSettingsUpdateInput,
  result: MemoryOrganizerSettings,
): string | null {
  if (result.revision !== input.expectedRevision + 1) return 'Memory Organizer settings revision mismatch';
  const expected = cloneMemoryOrganizerSettingsDraft(input.draft);
  const actual = cloneMemoryOrganizerSettingsDraft(result);
  return JSON.stringify(actual) === JSON.stringify(expected)
    ? null
    : 'Memory Organizer settings result does not match its input';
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

export function memoryOrganizerModelRefValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || !canonicalId(value.id)
    || !canonicalId(value.providerId)
    || !boundedText(value.label)) {
    return 'Memory Organizer Model reference is invalid';
  }
  return null;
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

function memoryQuotaScopeKeyValidationError(value: unknown): string | null {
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

function memoryQuotaRowValidationError(value: unknown): string | null {
  const scopeError = memoryQuotaScopeKeyValidationError(value);
  if (scopeError) return scopeError;
  if (!isRecord(value)) return 'Memory quota row must be an object';
  for (const field of [value.used, value.limit, value.headroom, value.unreviewedCount, value.archivedCount]) {
    if (!nonNegativeInteger(field)) return 'Memory quota row counts are invalid';
  }
  if (value.oldestUnreviewedAgeDays !== null && !nonNegativeInteger(value.oldestUnreviewedAgeDays)) {
    return 'Memory quota oldest unreviewed age is invalid';
  }
  if (!includes(MEMORY_QUOTA_LEVELS, value.level)) return 'Memory quota row level is invalid';
  if (value.limit !== MEMORY_ORGANIZER_SCOPE_LIMIT
    || value.headroom !== (value.limit as number) - (value.used as number)) {
    return 'Memory quota row limit or headroom is inconsistent';
  }
  if (value.level !== memoryQuotaLevel(value.headroom as number)) {
    return 'Memory quota row level is inconsistent';
  }
  return null;
}

function memoryOrganizerEntryRefValidationError(value: unknown): string | null {
  return isRecord(value)
    && canonicalId(value.id)
    && canonicalText(value.slug)
    && positiveInteger(value.expectedRevision)
    ? null
    : 'Memory Organizer entry reference is invalid';
}

function tokenUsageValidationError(value: unknown): string | null {
  if (!isRecord(value)
    || !nonNegativeInteger(value.input)
    || !nonNegativeInteger(value.output)
    || !nonNegativeInteger(value.total)
    || value.total !== (value.input as number) + (value.output as number)) {
    return 'Memory Organizer token usage is invalid';
  }
  return null;
}

function actionCountsValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory Organizer action counts are invalid';
  return MEMORY_ORGANIZER_ACTIONS.every((action) => nonNegativeInteger(value[action]))
    ? null
    : 'Memory Organizer action counts are invalid';
}

function rejectionBucketValidationError(value: unknown): string | null {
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

function quotaScopeKey(value: MemoryQuotaScopeKey): string {
  return `${value.scope}:${value.workspacePath ?? ''}`;
}

function canonicalStringArrayError(value: unknown, maximum: number, allowEmpty: boolean): string | null {
  if (!Array.isArray(value) || value.length > maximum || (!allowEmpty && value.length === 0)) {
    return 'must be a bounded array';
  }
  const seen = new Set<string>();
  for (const item of value) {
    if (!boundedText(item)) return 'contains invalid text';
    if (seen.has(item as string)) return 'contains duplicates';
    seen.add(item as string);
  }
  return null;
}

function canonicalId(value: unknown): value is string {
  return canonicalText(value)
    && value.length <= MEMORY_ORGANIZER_ID_MAX_LENGTH
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value);
}

function boundedText(value: unknown): value is string {
  return canonicalText(value) && value.length <= MEMORY_ORGANIZER_TEXT_MAX_LENGTH;
}

function canonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function positiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function nonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function validTimestamp(value: unknown): value is string {
  return canonicalText(value) && !Number.isNaN(Date.parse(value));
}

function includes<const T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory Organizer value: ${String(value)}`);
}
