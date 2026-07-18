import type { HealthService } from '../contracts/HealthService';
import type { HealthStatus } from '../domain/health';

export class MockHealthService implements HealthService {
  async check(): Promise<HealthStatus> {
    await new Promise((resolve) => setTimeout(resolve, 100));

    const fixture = {
      app: 'NonaCode (Mock)',
      data_dir: '/mock/data',
      chat_history_db: 'OK (mock)',
      config_db: 'OK (mock)',
      memory_index_db: 'OK (mock)',
      memory_root: '/mock/memory',
      memory_global_dir: '/mock/memory/global',
      memory_projects_dir: '/mock/memory/projects',
      ledger_db: 'OK (mock)',
      chat_history_user_version: 1,
      config_user_version: 1,
      memory_index_user_version: 1,
      chat_history_table_count: 0,
      memory_entry_count: 0,
      memory_limits: {
        max_body_bytes: 8192,
        max_daily_body_bytes: 65536,
        daily_near_limit_bytes: 57344,
        max_scope_entries: 500,
        default_daily_retention_days: 90,
        recent_days_limit: 7,
      },
    };

    return {
      app: fixture.app,
      dataDir: fixture.data_dir,
      chatHistoryDb: fixture.chat_history_db,
      configDb: fixture.config_db,
      memoryIndexDb: fixture.memory_index_db,
      memoryRoot: fixture.memory_root,
      memoryGlobalDir: fixture.memory_global_dir,
      memoryProjectsDir: fixture.memory_projects_dir,
      ledgerDb: fixture.ledger_db,
      chatHistoryUserVersion: fixture.chat_history_user_version,
      configUserVersion: fixture.config_user_version,
      memoryIndexUserVersion: fixture.memory_index_user_version,
      chatHistoryTableCount: fixture.chat_history_table_count,
      memoryEntryCount: fixture.memory_entry_count,
      memoryLimits: {
        maxBodyBytes: fixture.memory_limits.max_body_bytes,
        maxDailyBodyBytes: fixture.memory_limits.max_daily_body_bytes,
        dailyNearLimitBytes: fixture.memory_limits.daily_near_limit_bytes,
        maxScopeEntries: fixture.memory_limits.max_scope_entries,
        defaultDailyRetentionDays: fixture.memory_limits.default_daily_retention_days,
        recentDaysLimit: fixture.memory_limits.recent_days_limit,
      },
    };
  }
}
