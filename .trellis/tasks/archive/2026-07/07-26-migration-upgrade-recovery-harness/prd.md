# Migration Upgrade And Recovery Harness

## Goal

为 NonaCode 的三个独立 SQLite 数据库建立可重复、可审计的升级、备份、恢复和跨库部分失败验证基座，使后续 migration task 能证明受支持旧版本升级不丢数据，并能用一致快照恢复，而不是声称存在并未实现的 down migration。

## Background

- 当前数据库版本为 chat-history v12、config v1、memory v3；启动时按 chat-history -> config -> memory 顺序分别执行 `to_latest`。
- `rusqlite_migration` 保证单库 migration transaction 原子性，但三个数据库之间没有共同事务；后一个数据库失败时，前一个数据库可能已经提交升级。
- 当前仅有 chat-history v11 -> v12 的局部升级测试；config 只有空 v0 -> v1，memory 缺少 v2 -> v3 数据保留测试。
- SQLite 连接使用 WAL。直接复制主文件可能遗漏已提交的 WAL 页面，备份验证必须使用 SQLite Online Backup API 或等价的一致快照机制。
- 当前路线图只要求 harness 与备份/恢复说明，不要求在应用启动时自动备份；旧版路线图的自动备份表述不再是本任务承诺。

## Requirements

- 新增可复用的 Rust test-only migration/recovery harness，不新增 Tauri command、产品服务、runtime feature、数据库 migration 或应用启动时备份行为。
- 受支持旧版本固定为 chat-history v11、config v0（首版前的干净数据库）和 memory v2；fixture 必须由已注册 migration 程序化构造，不提交被 `.gitignore` 排除的 SQLite 二进制文件。
- chat-history v11 与 memory v2 fixture 必须包含代表数据；升级后校验数据、目标 schema/index/FTS 行为和 `PRAGMA user_version`。config v0 必须升级到 v1，并证明约束有效且可写入有效 workspace 数据。
- 备份必须保持三个数据库的相对布局，使用 SQLite Online Backup API 读取一致快照，并在发布 backup 目录前以 read-only connection 对每个 snapshot 执行 `PRAGMA quick_check` 和版本读取。
- Backup drill 必须至少在 chat-history source 上设置 WAL mode、关闭 auto-checkpoint、保持 writer connection 打开并提交一条 WAL-resident sentinel；恢复副本必须包含该 sentinel，证明不是只复制 main file。
- 备份与恢复必须写入同级 staging 目录并在完成后 rename；目标目录已存在、staging 冲突、任一数据库复制/校验失败时均失败，不覆盖已有 backup 或 restore target。
- 恢复只写入新的空目标目录。现有 live data 必须由操作者先隔离/重命名；harness 和 runbook 不提供原地覆盖恢复。
- 增加 test-only failpoint，可在 backup/restore 处理第 N 个数据库前失败；测试必须证明 existing target/staging 不被删除或覆盖，helper 本次创建的 staging 被清理且 final target 未发布。
- 增加跨库部分成功 fixture：备份 v11/v0/v2 后记录三个 backup main file bytes，再令 live memory DB 变成未知高版本，使 `AppDatabase::open_at` 在 chat/config 已升级后失败；以 read-only connection 验证 backup bytes/versions 不变，再恢复并成功重试到 v12/v1/v3。
- 新增 code-spec/runbook，明确 DB 布局、支持版本、backup/restore 步骤、WAL 约束、失败矩阵、repair checklist、隐私边界和 no-down-migration 规则。
- 路线图标记 Task 0.5.1 完成并把下一任务指向 Task 0.6.1；不改变 40 个 contracts/AppServices slots。

## Acceptance Criteria

- [x] test-only harness 能程序化创建 chat v11、config v0、memory v2 fixture，并读取三个 `user_version`。
- [x] `AppDatabase::open_at` 从该 fixture 升级到 v12/v1/v3；chat/memory 代表数据保留，v12 indexes、config constraints 和 memory trigram FTS 可执行。
- [x] Online backup/restore drill 保持三库相对路径和数据；每个 snapshot `quick_check = ok`，WAL-resident sentinel 存在，恢复目标可再次通过 `AppDatabase::open_at`。
- [x] existing target/staging 和 backup/restore 第 N 库 failpoint 均不覆盖既有内容；helper-created staging 被清理，final target未发布。
- [x] 跨库部分成功测试证明 chat/config 可先提交而 memory 失败；原 backup main file bytes 和 v11/v0/v2 versions 均不变，恢复后可重试到 v12/v1/v3。
- [x] backend migration-recovery code-spec 包含七段式可执行契约、cross-DB repair checklist、WAL/隐私规则，并明确不支持 down migration和启动时自动备份。
- [x] `cargo fmt`、clippy `-D warnings`、Rust tests、`pnpm test --run`、`pnpm build`、security/contract/roadmap/Trellis/whitespace gates 全部通过。

## Out Of Scope

- 不新增或修改 migration SQL，不改变数据库当前版本。
- 不在应用启动时自动备份，不新增备份 UI、Tauri command、定时任务、云同步或保留期策略。
- 不实现 down migration，不原地覆盖 live database，不声称三个 SQLite 文件具备跨库原子事务。
- 不把 `WorkspaceStore` 的 v12 `cwd_key` 业务 backfill 移入 migration；本任务只验证 schema upgrade/recovery 基座。

## Technical Notes

- config v0 是首版 schema 之前的干净数据库，没有可承诺保留的 config domain row；验收以升级后约束和有效写入证明为准。
- 本任务新增的 recovery evidence、runbook示例和测试断言只记录 code-owned database id、版本、阶段和计数；不打印绝对路径、SQL、用户数据或原始错误链。本任务不改变既有 `AppDatabase`/Health 的路径行为。
- Goal 模式已由用户授权跳过 Trellis 的重复人工确认；规划工件完成且无用户决策阻塞后可直接进入实现。
