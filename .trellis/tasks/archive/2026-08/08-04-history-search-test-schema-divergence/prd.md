# PRD — History Search Test Schema Divergence (Task 1.3.1 P0)

## 来源

Phase 3 深度审计 P0 #4。审计日期 2026-08-03,本任务执行日期 2026-08-04。

## 背景与发现

`src-tauri/src/services/history_search/store.rs` 的 `#[cfg(test)]` 模块中,`setup_test_db()`(line 496)手工 `CREATE TABLE chatHistorySegment`、`chatHistory`、`chatHistoryMessageFts`,与生产 schema 存在三处结构差异:

### 差异 1: `chatHistorySegment` 列与约束

| 列 / 约束 | 测试 schema (store.rs:534-544) | 生产 schema (`002_chathistory_segment.sql`) |
|---|---|---|
| `id TEXT PRIMARY KEY` | **存在** | **不存在** |
| `cwd TEXT NOT NULL` | **存在** | **不存在** |
| `summary_json TEXT` | 缺失 | 存在(nullable) |
| `message_count ... DEFAULT 0` | 无 DEFAULT | 有 DEFAULT 0 |
| `PRIMARY KEY (conversation_id, segment_index)` | 无 | 复合主键 |
| `UNIQUE (conversation_id, segment_id)` | 无 | 存在 |
| `FOREIGN KEY (conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE` | 无 | 存在 |

### 差异 2: `chatHistory` 列

| | 测试 (4 列) | 生产 (001 + 012 = 15 列) |
|---|---|---|
| `cwd` | `NOT NULL` | nullable (`TEXT`) |
| `cwd_key` | nullable (由 `012_workspace_cwd_key.sql ALTER TABLE` 添加,无 NOT NULL) |
| `provider_id`, `model` | 缺失 | `NOT NULL` |
| `created_at`, `updated_at` | 缺失 | `NOT NULL` |
| 其他 9 列 (`title`, `session_id`, `context_meta_json`, `active_segment_index`, `total_segment_count`, `total_message_count`, `is_pinned`, `pinned_at`) | 部分缺失 | 存在 |

### 差异 3: 测试 INSERT 语句与生产 schema 不兼容

测试代码包含 **17 处 `INSERT INTO chatHistory (id, cwd, cwd_key, title) ...`** 与 **9 处 `INSERT INTO chatHistorySegment (id, conversation_id, segment_index, segment_id, cwd, messages_json, message_count, created_at, updated_at) ...`**。

这两组 INSERT 语句在**生产 schema 上无法执行** —— `id` 与 `cwd` 列在生产 `chatHistorySegment` 上不存在,生产 `chatHistory` 又要求 `provider_id`、`model`、`created_at`、`updated_at` (NOT NULL)。

`chatHistoryMessageFts` 虚表 schema 与生产 `004_chathistory_fts.sql` 一致,**无差异**。

## 影响

- 所有 21 个 `history_search` 测试针对**虚构 schema** 运行 —— 全绿不代表生产代码正确。
- 若 `HistorySearchStore` 的查询代码意外依赖生产 schema 的某个约束(如复合主键、FK CASCADE、UNIQUE),缺陷**无法被测试发现**。
- 已有一个相邻测试文件 `chat_history_integration_tests.rs` 用 `chat_history_migrations().to_latest(&mut conn)` 正确建表 —— 本仓存在"正确写法"的先例,但 `history_search/store.rs` 未对齐。

## 目标

让 `history_search/store.rs` 测试针对**真实生产 schema** 运行,与 `chat_history_integration_tests.rs` 模式对齐,从而:
- 测试覆盖的语义和查询路径与生产一致。
- 未来 schema 迁移自动同步到测试。
- 任何依赖生产约束(复合 PK / UNIQUE / FK)的查询 bug 都能被测试暴露。

## 范围

**仅修改** `src-tauri/src/services/history_search/store.rs` 的 `#[cfg(test)]` 模块。**不改动**:
- 生产 schema 迁移文件。
- `HistorySearchStore` 的非测试代码。
- 任何其他 services 的测试。

## 需求

- **R1**:`setup_test_db()` 改为使用 `crate::db::migrations::chat_history_migrations().to_latest(&mut conn)` 建表,迁移文件成为**唯一真相源**。
- **R2**:启用 `PRAGMA foreign_keys = ON`(与生产 `open_configured_connection` 一致),让 FK CASCADE 实际生效,任何对 FK 关系的测试假设都能被验证。
- **R3**:新增测试 helper `seed_conversation(conn, id, cwd, cwd_key, title, created_at, updated_at)`,封装 `INSERT INTO chatHistory (...)` 包含所有 NOT NULL 列(`provider_id`、`model`、`created_at`、`updated_at`)。`cwd` 与 `cwd_key` 由调用方提供以保持测试场景的灵活性。
- **R4**:新增测试 helper `seed_segment(conn, conversation_id, segment_index, segment_id, messages_json, message_count, created_at, updated_at)`,封装 `INSERT INTO chatHistorySegment (...)`,**不含 `id`/`cwd` 列**(与生产对齐)。
- **R5**:重写所有 17 处 `INSERT INTO chatHistory` 改为调用 `seed_conversation` helper。
- **R6**:重写所有 9 处 `INSERT INTO chatHistorySegment` 改为调用 `seed_segment` helper。
- **R7**:`chatHistoryMessageFts` 的 INSERT 语句保持不变(schema 已对齐),但需要复核每条语句列名顺序与生产一致。
- **R8**:所有 21 个测试继续通过 —— 测试断言不变,只是底层 schema 与生产对齐。
- **R9**:新增 1 个回归测试 `setup_uses_real_migration_schema`,通过查询 `sqlite_master` 断言 `chatHistorySegment` 表的 `sql` 列包含 `PRIMARY KEY (conversation_id, segment_index)`、`UNIQUE (conversation_id, segment_id)`、`FOREIGN KEY (conversation_id) REFERENCES chatHistory(id)`,且**不含** `id TEXT PRIMARY KEY` 或 `cwd TEXT NOT NULL`(作为 chatHistorySegment 列)。这是防止未来回退的哨兵。

## 验收

- `cargo test --lib history_search` 全绿,21 + 1 = 22 个测试通过。
- `cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 无 warning。
- `cargo test --lib` 全套(243 + 1 = 244 个测试)无回归。
- 验证代理 (`subagent_type="verification"`) 独立确认 R1-R9,verdict PASS。
- `BACKEND_ROADMAP.md` Task 1.3.1 加 P0 fix 备注。

## 风险

- **风险 A:测试数据触发生产 schema 的 NOT NULL 约束**:某些测试可能 INSERT 时未提供 `created_at`/`updated_at`/`provider_id`/`model` —— helper 用合理默认填充即可,但需复核每处调用点是否需要自定义。
- **风险 B:FK CASCADE 影响测试隔离**:启用 `foreign_keys = ON` 后,DELETE chatHistory 行会 CASCADE 删 chatHistorySegment 行。21 个测试各自用独立 `setup_test_db()`(新连接),互相隔离,无影响。
- **风险 C:复杂 INSERT 数据格式**:某些测试构造 JSON 字符串作为 `messages_json`,helper 接受 `&str` 参数,不需要变更数据本身。
- **风险 D:`cwd_key` 生成方式**:`test_cwd_key` helper 当前已存在(line 492),假设用 `workspace_path_key(workspace)`。复核签名不变。

## 不在范围

- 修复 `provider_id`/`model` 等列的语义(只是让测试 schema 对齐,不改 store 查询逻辑)。
- 重构其他 services 的测试 schema(若审计发现类似问题,作为后续任务)。
- 修复 P0 #1 备注的 `aliases.first()`/`MEMORY_QUERY_MIN_LENGTH` 之类的 P1 项。
