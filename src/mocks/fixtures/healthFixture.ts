import type { HealthStatus } from '../../domain/health';

export const healthFixture: HealthStatus = {
  app: 'NonaCode (Mock)',
  dataDir: '/mock/data',
  chatHistoryDb: 'OK (mock)',
  configDb: 'OK (mock)',
  memoryIndexDb: 'OK (mock)',
  memoryRoot: '/mock/memory',
  memoryGlobalDir: '/mock/memory/global',
  memoryProjectsDir: '/mock/memory/projects',
  ledgerDb: 'OK (mock)',
  chatHistoryUserVersion: 1,
  configUserVersion: 1,
  memoryIndexUserVersion: 1,
  chatHistoryTableCount: 0,
  memoryEntryCount: 0,
  memoryLimits: {
    maxBodyBytes: 8192,
    maxDailyBodyBytes: 65536,
    dailyNearLimitBytes: 57344,
    maxScopeEntries: 500,
    defaultDailyRetentionDays: 90,
    recentDaysLimit: 7,
  },
};
