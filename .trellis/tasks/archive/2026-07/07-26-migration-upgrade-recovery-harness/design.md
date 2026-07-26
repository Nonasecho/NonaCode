# Migration Upgrade And Recovery Harness Design

## Boundary

本任务增加测试基础设施与可执行恢复规范，不改变 production startup、IPC、数据库 schema 或 service composition。

```text
registered migrations -> supported old fixture (v11/v0/v2)
                     -> SQLite online backup -> staged backup set -> verified backup set
                     -> AppDatabase::open_at -> v12/v1/v3 assertions

verified backup set -> staged restore set -> verified restore set
                    -> AppDatabase::open_at -> latest versions and data assertions
```

## Test Module And Signatures

在 `src-tauri/src/db/recovery.rs` 建立 `#[cfg(test)]` module，由 `db/mod.rs` 条件引入。核心测试 helper 采用以下边界：

```text
create_supported_fixture(data_dir: &Path) -> Result<FixtureEvidence>
read_database_versions(data_dir: &Path) -> Result<DatabaseVersions>
create_backup_set(source_dir: &Path, backup_dir: &Path) -> Result<DatabaseVersions>
restore_backup_set(backup_dir: &Path, restore_dir: &Path) -> Result<DatabaseVersions>
assert_snapshot_integrity(data_dir: &Path) -> Result<DatabaseVersions>
create_backup_set_with_failpoint(..., fail_before_database: Option<usize>) -> Result<...>
restore_backup_set_with_failpoint(..., fail_before_database: Option<usize>) -> Result<...>
```

`DatabaseVersions` 显式包含 `chat_history`、`config`、`memory_index`。数据库布局由 code-owned descriptors 集中定义 logical id 与相对路径；supported/latest versions 是测试常量，fixture builder 显式调用三个已注册 migration factory。helper 不接受用户提供的相对路径或任意数据库列表。

## Fixture Contract

- chat-history：通过 `to_version(11)` 创建 schema，插入一条 `chatHistory` 和一条 `pipeline_ledger`；升级后 rows 保留、`cwd_key` columns 存在、两个 v12 indexes 存在、version 为 12。
- config：创建空 SQLite v0；升级后 version 为 1，workspace tables/index 存在，非法空 name/path 被 constraint 拒绝，有效 project/state 可提交。
- memory：通过 `to_version(2)` 创建 schema，插入 `memory_meta` 与 `memory_fts`；升级后 rows 保留、`memory_fts_tri` 可写入并用 trigram MATCH 查询、version 为 3。

所有 fixture 在独立 `tempfile::TempDir` 下创建，禁止共享固定临时路径。

## Backup And Restore Contract

启用 `rusqlite` 的 `backup` feature。对每个 descriptor：

1. 打开 source connection；SQLite Online Backup API 将 main database 写入 staging 下的目标文件，因此已提交 WAL 页面进入一致 snapshot。
2. 以 `SQLITE_OPEN_READ_ONLY` 打开 snapshot，要求 `PRAGMA quick_check` 返回唯一一行 `ok`，并读取 `user_version`；验证过程不得改写 main file evidence。
3. 三库全部成功后，将 `<target>.partial` rename 为最终 target。

backup/restore target 或 staging 已存在时立即失败且保留其 sentinel 内容。test-only `fail_before_database` 在 descriptor index 处确定性失败，用于覆盖第一个文件已写入后的中途失败。任一步失败时最终 target 不创建；helper 只清理自己本次创建且仍位于明确 target sibling 的 staging。restore 使用同一 Online Backup API 从已验证 snapshot 写到新 staging，绝不覆盖 existing data directory。

WAL evidence：backup drill 为 chat-history source 设置 `journal_mode=WAL` 与 `wal_autocheckpoint=0`，保持 writer connection 打开，提交只存在于 WAL snapshot视角的 sentinel并确认 `-wal` 文件非空。另一个 connection执行 Online Backup；恢复副本必须读到 sentinel。该断言证明实现不是 main-file-only copy。

## Failure And Cross-DB Recovery

故障 fixture 顺序：

1. 创建 v11/v0/v2 live set并生成 backup，记录三个 main files 的原始 bytes和 read-only versions。
2. 将 live memory `user_version` 改为 4，模拟当前代码不认识的 future/corrupt database。
3. 调用 `AppDatabase::open_at`；chat 和 config migration 已独立提交，memory 拒绝，返回 error。
4. 断言 live versions 为 12/1/4，证明不能声称 cross-DB atomicity。
5. 以 read-only connection 断言 backup main file bytes、versions和代表数据仍为原始 v11/v0/v2 evidence。
6. 从 backup 恢复到新目录，调用 `AppDatabase::open_at`，断言恢复副本升级至 12/1/3并保留代表数据。

repair checklist 将要求：停止 writer、保留 failed live set、识别三库版本/quick_check、选择同一 backup set、恢复到新目录、升级并执行 domain assertions、原子切换由人工/发布工具单独负责、失败则回到未改动 backup。

## Compatibility And Privacy

- 不改变 `AppDatabase` public API、Health payload、commands、RuntimeConfig、capabilities 或 contracts。
- 本任务新增的 snapshot manifest/evidence、runbook示例和测试断言只包含 logical DB id、相对路径、版本、integrity status；不记录绝对路径、SQL、row payload 或 secret。既有 `AppDatabase` error/Debug和 Health path contract不在本任务修改范围。
- current startup 仍会原地运行 migrations；本任务的 harness 证明发布/支持流程如何在执行前创建一致 backup，而非偷偷改变 startup semantics。

## Rollback

代码回滚只移除 test module、`rusqlite backup` feature 和 spec；没有 schema 或用户数据回滚。实际版本回退使用已验证 backup 恢复到新目录或保持 newer additive schema 的 feature fallback，永远不调用不存在的 down migration。

## Risks

- SQLite Online Backup 只能保证单个数据库 snapshot；三个数据库的 copy 时刻不同，因此 backup set 不是跨库事务。runbook 必须在停止 application/writers 后执行，并在恢复后跑 repair checklist。
- directory rename 在同一 filesystem 上才具备预期原子性；staging 必须是 final target sibling。
- 测试故障通过未知 `user_version` 注入，不模拟所有磁盘满/权限/掉电情况；I/O failure contract由 existing-target/staging refusal和错误传播覆盖，发布环境仍需 restore drill。
