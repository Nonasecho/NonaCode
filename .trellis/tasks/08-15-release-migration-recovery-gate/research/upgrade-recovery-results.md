# 旧 DB 升级结果 与 Restore Drill（Task 10.5.1 R2/R3）

执行日期：2026-08-15。参照 `.trellis/spec/backend/migration-recovery.md` 约定核对/补齐，
全部证据为程序化验证（无提交的 `.sqlite3`/`-wal`/`-shm` 文件）。

## R2 旧 DB 升级结果

### 三库支持版本与当前版本

| 逻辑 id | 相对路径 | Task 0.5.1 fixture | 当前版本 |
|---|---|---|---|
| `chat_history` | `chat-history.sqlite3` | 11 | 18 |
| `config` | `config.sqlite3` | 1 | 21 |
| `memory_index` | `memory/memory-index.sqlite3` | 2 | 4 |

### Fixture 升级测试清单（全部通过，`cargo test db::migrations::tests` 23 个测试）

chat-history（11→18 基线 + 关键中间版本）：

- `chat_history_v12_fixture_upgrades_to_v14_preserving_rows`：v12→latest 保留会话行，
  v13 `preview`/`unread_count` 默认值，`chatHistoryActiveConversation` 可写且级联。
- `chat_history_legacy_v13_fts_upgrades_to_v14_preserving_rows`：legacy v13 message
  FTS 缺 `cwd_key` 的 schema drift 事务性修复，保留 FTS `rowid`/content，工作区初始化
  后 `cwd_key` 归一可搜（另见 `workspace::store` 的
  `legacy_v13_history_fts_is_migrated_repaired_and_searchable` /
  `v11_and_v12_history_fts_is_migrated_repaired_and_searchable`）。
- `chat_history_v17_fixture_upgrades_to_v18_preserving_pipeline_rows`：v17→v18 新增
  `pipeline_lifecycle`（phase CHECK、revision、FK cascade），既有 pipeline ledger/
  entry 行存活，lifecycle 表升级后可写。
- 4 个 v13 malformed FTS 形状 fail-closed 测试（unsupported schema/tokenizer/options/
  额外 option）留在 v13，不发布半成品。

config（1→21 基线 + 每步关键版本，v1/v2/v7/v8/v12/v13/v14/v15/v16/v17/v18）：

- v1→latest 保留 workspace 行与 active 选择，新增 Provider/Model Settings、Agent
  Settings、Organizer Settings 等 seed 状态。
- v2→latest 保留 workspace 与自定义 Provider 行（display_name / revision 7）。
- v7→v8 `workspace_file_state`、v8→v9 `provider_credential`（CHECK 重建，v8 拒绝
  `keystore`、v9 接受）、v12→v13 cron task catalog、v13→v14 cron run history、v14→v15
  MCP Hub catalog、v15→v16 MCP Server catalog（保留既有 Hub catalog）、v16→v17
  ClawHub catalog、v17→v18 terminal/jobs state、v18→v19 tunnel state——每步均断言保留
  既有行 + 新对象可写 + 约束拒绝非法行。
- `config_migrations_create_workspace_provider_and_agent_schema` 全量 schema/约束断言。

memory（2→4 基线 + v3→v4 补齐）：

- recovery harness `create_supported_fixture`（memory v2）+ `assert_upgraded_data`：
  metadata/FTS 保留、trigram MATCH 可用。
- **本任务补齐** `memory_v3_fixture_upgrades_to_v4_adding_catalog_columns`：v3→v4 新增
  `id`/`revision`/`workspace_path`/`review_status`/`confidence_auto_downgraded` 列，
  `id` 从 slug 回填，既有 metadata/FTS 行保留，`memory_catalog_state` seed
  catalog_revision=1。（此前仅 `memory_migrations_create_expected_schema` 与
  `memory::store::migration_adds_catalog_columns`，缺 v3→v4 逐版本 fixture。）

### 三库合并升级（recovery harness）

`db::recovery::tests::upgrades_supported_fixtures_and_preserves_data`：chat v11 / config
v1 / memory v2 三个 fixture 同目录 → `AppDatabase::open_at` → 全部到 latest（18/21/4），
`assert_upgraded_data` 覆盖代表数据、索引、FTS、workspace 归一、config 约束与 seed。

## R3 Restore Drill（Task 0.5.1 基座核对/补齐）

`src-tauri/src/db/recovery.rs` 4 个测试全部通过（`cargo test db::recovery`）：

| 测试 | 覆盖 |
|---|---|
| `upgrades_supported_fixtures_and_preserves_data` | fixture 升级 spine（见 R2） |
| `online_backup_and_restore_include_wal_resident_rows` | WAL-safe Online Backup（`Connection::backup`，非 `fs::copy`）：writer 打开 + `wal_autocheckpoint=0`，`-wal` 非空，备份/恢复后 sentinel 行仍在，恢复目录可前向升级 |
| `refuses_existing_targets_and_cleans_failpoint_staging` | 发布原子性：final/staging 冲突不修改 sentinel；backup/restore failpoint 删除 helper 创建的 staging、不发布 final target |
| `restores_after_cross_database_partial_upgrade_failure` | 跨库部分失败修复：memory 未来版本 → chat/config 先到 latest 后启动失败（fail closed），预失败备份保持只读版本与 main-file bytes 不变（immutable evidence），完整旧备份 → 新目录 restore → 前向升级 → 代表数据断言全过 |

### 跨库部分失败 Repair Checklist（恢复流程核对）

- [x] 应用写入者停止；失败 live 数据单独保留（`restores_after_...` 保留 data_dir 直到
      restore 验证后移除）。
- [x] 三个逻辑库文件在预期相对路径（代码自有 `DATABASES` 常量，非调用方提供）。
- [x] 每个文件只读 `PRAGMA quick_check` = `ok`；版本一起记录（`assert_snapshot_integrity`）。
- [x] 版本差异视为部分进度，不作损坏证据或 group rollback 证据。
- [x] 选定备份是完整一套且 restore 期间不变（backup bytes 对比）。
- [x] restore 目标全新，staging 三文件全部验证后才 rename 发布。
- [x] `AppDatabase::open_at` 到达注册 latest。
- [x] 代表数据 / 索引 / 约束 / FTS / workspace 归一通过（`assert_upgraded_data`）。
- [x] 无 down migration、无 in-place overwrite、无 raw SQL/row payload/绝对私有路径
      出现在恢复证据中。

## 门禁

`cargo fmt --check` / `cargo clippy --all-targets -- -D warnings` / `cargo test`
（560 tests，含本任务新增 memory v3→v4 测试）全绿。
