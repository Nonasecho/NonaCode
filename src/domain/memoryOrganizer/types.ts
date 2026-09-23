import type { MemoryScope, MemoryEditableDraft } from '../memory';

/**
 * The memory organizer vocabulary: the mode/status unions, the field shapes they build and the constants those unions derive from.
 *
 * Part of the split of the former 1 056-line `domain/memoryOrganizer.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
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

export type RetriableMemoryOrganizerMutationArgs =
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
