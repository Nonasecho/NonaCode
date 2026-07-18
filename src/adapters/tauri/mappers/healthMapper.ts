import type { HealthStatus } from '../../../domain/health';
import {
  expectNumber,
  expectRecord,
  expectString,
} from './validation';

export function mapHealthStatusIpc(value: unknown): HealthStatus {
  const context = 'health_check';
  const dto = expectRecord(value, context);
  const limits = expectRecord(dto.memory_limits, `${context}.memory_limits`);

  return {
    app: expectString(dto, 'app', context),
    dataDir: expectString(dto, 'data_dir', context),
    chatHistoryDb: expectString(dto, 'chat_history_db', context),
    configDb: expectString(dto, 'config_db', context),
    memoryIndexDb: expectString(dto, 'memory_index_db', context),
    memoryRoot: expectString(dto, 'memory_root', context),
    memoryGlobalDir: expectString(dto, 'memory_global_dir', context),
    memoryProjectsDir: expectString(dto, 'memory_projects_dir', context),
    ledgerDb: expectString(dto, 'ledger_db', context),
    chatHistoryUserVersion: expectNumber(dto, 'chat_history_user_version', context),
    configUserVersion: expectNumber(dto, 'config_user_version', context),
    memoryIndexUserVersion: expectNumber(dto, 'memory_index_user_version', context),
    chatHistoryTableCount: expectNumber(dto, 'chat_history_table_count', context),
    memoryEntryCount: expectNumber(dto, 'memory_entry_count', context),
    memoryLimits: {
      maxBodyBytes: expectNumber(limits, 'max_body_bytes', `${context}.memory_limits`),
      maxDailyBodyBytes: expectNumber(limits, 'max_daily_body_bytes', `${context}.memory_limits`),
      dailyNearLimitBytes: expectNumber(limits, 'daily_near_limit_bytes', `${context}.memory_limits`),
      maxScopeEntries: expectNumber(limits, 'max_scope_entries', `${context}.memory_limits`),
      defaultDailyRetentionDays: expectNumber(limits, 'default_daily_retention_days', `${context}.memory_limits`),
      recentDaysLimit: expectNumber(limits, 'recent_days_limit', `${context}.memory_limits`),
    },
  };
}
