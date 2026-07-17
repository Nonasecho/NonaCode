import type { HealthService, HealthStatus } from '../shared/health';

/**
 * Mock 实现的健康检查服务（用于浏览器开发/测试）
 */
export class MockHealthService implements HealthService {
  async check(): Promise<HealthStatus> {
    // 模拟网络延迟
    await new Promise((resolve) => setTimeout(resolve, 100));

    return {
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
  }
}
