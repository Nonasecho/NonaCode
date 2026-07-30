// Wire DTOs for the memory_organizer_* commands (Task 3.2.1). Shapes mirror the
// Rust DTOs in src-tauri/src/services/memory_organizer/store.rs (camelCase).

export interface MemoryOrganizerModelRefIpcDto {
  id: string;
  providerId: string;
  label: string;
}

export interface MemoryOrganizerSettingsDraftIpcDto {
  enabled: boolean;
  model: MemoryOrganizerModelRefIpcDto | null;
  frequency: string;
  localTime: string;
  weekday: number | null;
  targetScope: string;
  mode: string;
}

export interface MemoryOrganizerSettingsIpcDto extends MemoryOrganizerSettingsDraftIpcDto {
  revision: number;
  nextRunAt: string | null;
}

export interface MemoryOrganizerSettingsUpdateIpcArgs extends Record<string, unknown> {
  input: {
    expectedRevision: number;
    draft: MemoryOrganizerSettingsDraftIpcDto;
  };
}

export interface MemoryQuotaScopeKeyIpcDto {
  scope: string;
  workspacePath: string | null;
}

export interface MemoryQuotaRowIpcDto extends MemoryQuotaScopeKeyIpcDto {
  used: number;
  limit: number;
  headroom: number;
  unreviewedCount: number;
  archivedCount: number;
  oldestUnreviewedAgeDays: number | null;
  level: string;
}

export interface MemoryQuotaSummaryIpcDto {
  catalogRevision: number;
  generatedAt: string;
  rows: MemoryQuotaRowIpcDto[];
  tightestScope: MemoryQuotaScopeKeyIpcDto | null;
  level: string;
}

export interface MemoryQuotaReadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string | null;
  };
}

export interface MemoryOrganizerTokenUsageIpcDto {
  input: number;
  output: number;
  total: number;
}

export interface MemoryOrganizerActionCountsIpcDto {
  keep: number;
  'merge-into': number;
  delete: number;
  'mark-review': number;
  'rewrite-hint': number;
}

export interface MemoryOrganizerRunSummaryIpcDto {
  id: string;
  revision: number;
  trigger: string;
  status: string;
  phase: string;
  targetScope: string;
  workspacePath: string | null;
  mode: string;
  model: MemoryOrganizerModelRefIpcDto;
  startedAt: string;
  completedAt: string | null;
  catalogRevision: number;
  inputCount: number;
  finalCount: number;
  clusterCount: number;
  compressionRatio: number;
  tokenUsage: MemoryOrganizerTokenUsageIpcDto;
  quotaHeadroomAtStart: number;
  actionCounts: MemoryOrganizerActionCountsIpcDto;
  reviewNoteCount: number;
  rejectionCount: number;
  appliedDecisionCount: number;
  totalDecisionCount: number;
  failureMessage: string | null;
}

export interface MemoryOrganizerEntryRefIpcDto {
  id: string;
  slug: string;
  expectedRevision: number;
}

export interface MemoryOrganizerDecisionIpcDto {
  id: string;
  action: string;
  risk: string;
  reason: string;
  affectedSlugs: string[];
  sources: MemoryOrganizerEntryRefIpcDto[];
  target: MemoryOrganizerEntryRefIpcDto | null;
  targetDraft: MemoryEditableDraftIpcDto | null;
  eligible: boolean;
  defaultSelected: boolean;
  requiresAcknowledgement: boolean;
  acknowledgementText: string | null;
  applyState: string;
}

export interface MemoryOrganizerRejectionBucketIpcDto {
  code: string;
  label: string;
  count: number;
  details: string[];
}

// Reused from the memory mutation IPC contract (same editable-draft shape).
export interface MemoryOrganizerRelationDraftIpcDto {
  kind: string;
  targetSlug: string;
}

export interface MemoryEditableDraftIpcDto {
  description: string;
  body: string;
  confidence: string;
  sourceQuote: string | null;
  reasoning: string | null;
  aliases: string[];
  relations: MemoryOrganizerRelationDraftIpcDto[];
}

export interface MemoryOrganizerRunDetailIpcDto extends MemoryOrganizerRunSummaryIpcDto {
  settings: MemoryOrganizerSettingsIpcDto;
  reviewNotes: string[];
  rejectionBuckets: MemoryOrganizerRejectionBucketIpcDto[];
  decisions: MemoryOrganizerDecisionIpcDto[];
}

export interface MemoryOrganizerHistorySnapshotIpcDto {
  revision: number;
  statusFilter: string;
  runs: MemoryOrganizerRunSummaryIpcDto[];
}

export interface MemoryOrganizerHistoryIpcArgs extends Record<string, unknown> {
  input: {
    statusFilter: string;
  };
}

export interface MemoryOrganizerRunReadIpcArgs extends Record<string, unknown> {
  input: {
    runId: string;
  };
}

export interface MemoryOrganizerRunIpcArgs extends Record<string, unknown> {
  input: {
    expectedSettingsRevision: number;
    workspacePath: string | null;
  };
}

export interface MemoryOrganizerApplyIpcArgs extends Record<string, unknown> {
  input: {
    runId: string;
    expectedRunRevision: number;
    expectedCatalogRevision: number;
    decisionIds: string[];
    acknowledgedDecisionIds: string[];
  };
}

export interface MemoryOrganizerApplyResultIpcDto {
  run: MemoryOrganizerRunDetailIpcDto;
  catalogRevision: number;
  appliedDecisionIds: string[];
  updatedMemoryIds: string[];
  deletedMemoryIds: string[];
}

export interface MemoryOrganizerHistoryClearIpcArgs extends Record<string, unknown> {
  input: {
    expectedHistoryRevision: number;
  };
}

export interface MemoryOrganizerHistoryClearResultIpcDto {
  historyRevision: number;
  removedRunIds: string[];
  retainedActiveCount: number;
}

export interface MemoryOrganizerClearMemoryIpcArgs extends Record<string, unknown> {
  input: {
    expectedCatalogRevision: number;
  };
}

export interface MemoryOrganizerClearMemoryResultIpcDto {
  catalogRevision: number;
  deletedCount: number;
  invalidatedDecisionCount: number;
}
