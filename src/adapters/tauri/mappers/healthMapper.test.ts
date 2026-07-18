import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/types';
import { mapHealthStatusIpc } from './healthMapper';

const validHealthPayload = {
  app: 'NonaCode',
  data_dir: 'C:/data',
  chat_history_db: 'ok',
  config_db: 'ok',
  memory_index_db: 'ok',
  memory_root: 'C:/memory',
  memory_global_dir: 'C:/memory/global',
  memory_projects_dir: 'C:/memory/projects',
  ledger_db: 'ok',
  chat_history_user_version: 1,
  config_user_version: 2,
  memory_index_user_version: 3,
  chat_history_table_count: 4,
  memory_entry_count: 5,
  memory_limits: {
    max_body_bytes: 10,
    max_daily_body_bytes: 20,
    daily_near_limit_bytes: 18,
    max_scope_entries: 30,
    default_daily_retention_days: 40,
    recent_days_limit: 7,
  },
};

describe('mapHealthStatusIpc', () => {
  it('maps the complete snake_case payload to a camelCase domain model', () => {
    expect(mapHealthStatusIpc(validHealthPayload)).toEqual({
      app: 'NonaCode',
      dataDir: 'C:/data',
      chatHistoryDb: 'ok',
      configDb: 'ok',
      memoryIndexDb: 'ok',
      memoryRoot: 'C:/memory',
      memoryGlobalDir: 'C:/memory/global',
      memoryProjectsDir: 'C:/memory/projects',
      ledgerDb: 'ok',
      chatHistoryUserVersion: 1,
      configUserVersion: 2,
      memoryIndexUserVersion: 3,
      chatHistoryTableCount: 4,
      memoryEntryCount: 5,
      memoryLimits: {
        maxBodyBytes: 10,
        maxDailyBodyBytes: 20,
        dailyNearLimitBytes: 18,
        maxScopeEntries: 30,
        defaultDailyRetentionDays: 40,
        recentDaysLimit: 7,
      },
    });
  });

  it('rejects missing and invalid nested fields as IPC errors', () => {
    const invalidPayload = {
      ...validHealthPayload,
      memory_limits: { ...validHealthPayload.memory_limits, max_body_bytes: '10' },
    };

    expect(() => mapHealthStatusIpc(invalidPayload)).toThrowError(AppError);
    try {
      mapHealthStatusIpc(invalidPayload);
    } catch (error) {
      expect(error).toMatchObject({ code: 'IPC_ERROR' });
    }
  });
});
