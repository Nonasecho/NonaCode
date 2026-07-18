export interface MemoryLimits {
  maxBodyBytes: number;
  maxDailyBodyBytes: number;
  dailyNearLimitBytes: number;
  maxScopeEntries: number;
  defaultDailyRetentionDays: number;
  recentDaysLimit: number;
}

export interface HealthStatus {
  app: string;
  dataDir: string;
  chatHistoryDb: string;
  configDb: string;
  memoryIndexDb: string;
  memoryRoot: string;
  memoryGlobalDir: string;
  memoryProjectsDir: string;
  ledgerDb: string;
  chatHistoryUserVersion: number;
  configUserVersion: number;
  memoryIndexUserVersion: number;
  chatHistoryTableCount: number;
  memoryEntryCount: number;
  memoryLimits: MemoryLimits;
}
