import type {
  MemoryOrganizerApplyInput,
  MemoryOrganizerApplyResult,
  MemoryOrganizerClearMemoryInput,
  MemoryOrganizerClearMemoryResult,
  MemoryOrganizerHistoryClearInput,
  MemoryOrganizerHistoryClearResult,
  MemoryOrganizerHistoryInput,
  MemoryOrganizerHistorySnapshot,
  MemoryOrganizerModelRef,
  MemoryOrganizerRunDetail,
  MemoryOrganizerRunInput,
  MemoryOrganizerRunReadInput,
  MemoryOrganizerSettings,
  MemoryOrganizerSettingsUpdateInput,
  MemoryQuotaReadInput,
  MemoryQuotaSummary,
} from '../domain/memoryOrganizer';

export interface MemoryOrganizerService {
  listModels(): Promise<MemoryOrganizerModelRef[]>;
  readSettings(): Promise<MemoryOrganizerSettings>;
  updateSettings(input: MemoryOrganizerSettingsUpdateInput): Promise<MemoryOrganizerSettings>;
  readQuota(input: MemoryQuotaReadInput): Promise<MemoryQuotaSummary>;
  listHistory(input: MemoryOrganizerHistoryInput): Promise<MemoryOrganizerHistorySnapshot>;
  readRun(input: MemoryOrganizerRunReadInput): Promise<MemoryOrganizerRunDetail>;
  runNow(input: MemoryOrganizerRunInput): Promise<MemoryOrganizerRunDetail>;
  apply(input: MemoryOrganizerApplyInput): Promise<MemoryOrganizerApplyResult>;
  clearHistory(input: MemoryOrganizerHistoryClearInput): Promise<MemoryOrganizerHistoryClearResult>;
  clearMemory(input: MemoryOrganizerClearMemoryInput): Promise<MemoryOrganizerClearMemoryResult>;
}
