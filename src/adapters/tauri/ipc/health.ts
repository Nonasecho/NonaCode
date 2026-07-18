export interface MemoryLimitsIpcDto {
  max_body_bytes: number;
  max_daily_body_bytes: number;
  daily_near_limit_bytes: number;
  max_scope_entries: number;
  default_daily_retention_days: number;
  recent_days_limit: number;
}

export interface HealthStatusIpcDto {
  app: string;
  data_dir: string;
  chat_history_db: string;
  config_db: string;
  memory_index_db: string;
  memory_root: string;
  memory_global_dir: string;
  memory_projects_dir: string;
  ledger_db: string;
  chat_history_user_version: number;
  config_user_version: number;
  memory_index_user_version: number;
  chat_history_table_count: number;
  memory_entry_count: number;
  memory_limits: MemoryLimitsIpcDto;
}
