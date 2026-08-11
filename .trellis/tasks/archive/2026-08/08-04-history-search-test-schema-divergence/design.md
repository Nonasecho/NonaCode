# Design — History Search Test Schema Divergence (Task 1.3.1 P0)

## 决策表

| 决策 | 选项 | 选定 | 理由 |
|---|---|---|---|
| 建表方式 | A. 手工对齐 schema;B. 调用 `chat_history_migrations().to_latest` | **B** | 单一真相源;未来迁移自动同步;与 `chat_history_integration_tests.rs:163-168` 模式对齐 |
| FK pragma | A. 不启用;B. 启用 `PRAGMA foreign_keys = ON` | **B** | 生产 `open_configured_connection` 已启用;测试若不启用,FK CASCADE 约束形同虚设 |
| Helper 返回类型 | A. 返回 `()` panic on error;B. 返回 `Result<()>` | **A** | 21 个测试都是 `fn xxx() { ... }` 无 `Result` 返回;现有 INSERT 也都用 `.unwrap()`,helper 保持一致避免大面积改签名 |
| Helper 命名 | `seed_conversation` / `seed_segment` | 同左 | 与 `bindings.rs` 的 `find_active_skill_bindings` 风格一致,动词在前 |
| `seed_conversation` 必填参数 | 全部 NOT NULL 列 | `(conn, id, cwd, cwd_key, title, created_at, updated_at)` | `provider_id`/`model`/`session_id`/`context_meta_json` 等用合理默认(test-provider / test-model / NULL) |
| `seed_segment` 必填参数 | 业务相关的列 | `(conn, conversation_id, segment_index, segment_id, messages_json, message_count, created_at, updated_at)` | `summary_json` 默认 NULL |
| `cwd_key` 传参 | helper 内部计算 vs 调用方传 | 调用方传 | 测试需要 control 工作区差异;`test_cwd_key` helper 已存在 |
| 哨兵测试 | 单测 `setup_uses_real_migration_schema` | **加** | 防止未来回退到手工 schema;通过 `sqlite_master.sql` 文本断言关键约束存在 |

## 新 helper 实现

`#[cfg(test)]` 模块内、紧邻 `setup_test_db` 之后插入:

```rust
fn setup_test_db() -> Arc<Mutex<Connection>> {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.pragma_update(None, "foreign_keys", "ON").unwrap();
    crate::db::migrations::chat_history_migrations()
        .to_latest(&mut conn)
        .expect("apply chat_history migrations on in-memory test db");
    Arc::new(Mutex::new(conn))
}

/// Inserts a chatHistory row with all NOT NULL production columns populated.
/// `provider_id` and `model` are filled with test defaults since the store
/// queries do not exercise them.
fn seed_conversation(
    conn: &Connection,
    id: &str,
    cwd: &str,
    cwd_key: &str,
    title: &str,
    created_at: &str,
    updated_at: &str,
) {
    conn.execute(
        "INSERT INTO chatHistory \
         (id, title, provider_id, model, session_id, cwd, cwd_key, \
          context_meta_json, active_segment_index, total_segment_count, \
          total_message_count, is_pinned, pinned_at, created_at, updated_at) \
         VALUES (?1, ?2, 'test-provider', 'test-model', NULL, ?3, ?4, \
                 NULL, 0, 0, 0, 0, NULL, ?5, ?6)",
        params![id, title, cwd, cwd_key, created_at, updated_at],
    )
    .expect("insert chatHistory row");
}

/// Inserts a chatHistorySegment row with the production column set
/// (no `id`, no `cwd` — those columns do not exist in production).
fn seed_segment(
    conn: &Connection,
    conversation_id: &str,
    segment_index: i64,
    segment_id: &str,
    messages_json: &str,
    message_count: i64,
    created_at: &str,
    updated_at: &str,
) {
    conn.execute(
        "INSERT INTO chatHistorySegment \
         (conversation_id, segment_index, segment_id, summary_json, \
          messages_json, message_count, created_at, updated_at) \
         VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7)",
        params![
            conversation_id,
            segment_index,
            segment_id,
            messages_json,
            message_count,
            created_at,
            updated_at
        ],
    )
    .expect("insert chatHistorySegment row");
}
```

## INSERT 重写模式

每处现有的 INSERT 替换前/后示例(以 `test_search_happy_path` line 577-621 为例):

**之前**:
```rust
c.execute(
    "INSERT INTO chatHistory (id, cwd, cwd_key, title) VALUES (?, ?, ?, ?)",
    params!["conv1", &workspace, &cwd_key, "Test Conversation"],
)
.unwrap();

c.execute(
    "INSERT INTO chatHistorySegment (
        id, conversation_id, segment_index, segment_id, cwd,
        messages_json, message_count, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    params![
        "segment-row-1", "conv1", 0, "seg1", &workspace,
        r#"[{"id":"msg1",...}]"#, 1,
        "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z"
    ],
)
.unwrap();
```

**之后**:
```rust
seed_conversation(
    &c, "conv1", &workspace, &cwd_key, "Test Conversation",
    "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z",
);
seed_segment(
    &c, "conv1", 0, "seg1",
    r#"[{"id":"msg1",...}]"#, 1,
    "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z",
);
```

注意:
- `chatHistoryMessageFts` 的 INSERT **保持不变**(schema 已对齐),只删除其上方/下方的 chatHistory / chatHistorySegment 手写 INSERT,改为 helper 调用。
- `&workspace` 与 `&cwd_key` 仍由调用方从 `test_workspace` / `test_cwd_key` 取得。
- 每处 INSERT 的 `created_at`/`updated_at` 字面量保持原值(各测试有自己的时间戳,如 `"2024-01-01T00:00:00Z"`)。

## 哨兵测试

新增 `setup_uses_real_migration_schema`,作为防回退哨兵:

```rust
#[test]
fn setup_uses_real_migration_schema() {
    let conn = setup_test_db();
    let c = conn.lock().unwrap();

    // chatHistorySegment schema must match production 002_chathistory_segment.sql
    let segment_sql: String = c
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='chatHistorySegment'",
            [],
            |row| row.get(0),
        )
        .expect("query chatHistorySegment schema");

    assert!(
        segment_sql.contains("PRIMARY KEY (conversation_id, segment_index)"),
        "chatHistorySegment must have composite PK; got: {segment_sql}"
    );
    assert!(
        segment_sql.contains("UNIQUE (conversation_id, segment_id)"),
        "chatHistorySegment must have UNIQUE on (conversation_id, segment_id); got: {segment_sql}"
    );
    assert!(
        segment_sql.contains("REFERENCES chatHistory(id)"),
        "chatHistorySegment must have FK to chatHistory; got: {segment_sql}"
    );
    assert!(
        !segment_sql.contains("id TEXT PRIMARY KEY"),
        "chatHistorySegment must NOT have legacy `id TEXT PRIMARY KEY` column; got: {segment_sql}"
    );
    assert!(
        !segment_sql.contains("cwd TEXT NOT NULL"),
        "chatHistorySegment must NOT have legacy `cwd TEXT NOT NULL` column; got: {segment_sql}"
    );

    // Sanity: summary_json nullable column must be present (not just messages_json).
    assert!(
        segment_sql.contains("summary_json TEXT"),
        "chatHistorySegment must expose summary_json; got: {segment_sql}"
    );
}
```

## 失败模式分析

| 场景 | 现行行为 | 修复后 |
|---|---|---|
| 测试 INSERT 漏 `created_at`/`updated_at` | 通过(测试 schema 没这俩列) | **失败**(NOT NULL 约束);但 helper 总是传入,所以不触发 |
| 测试 INSERT 写 `cwd` 到 chatHistorySegment | 通过(虚构列) | **失败**(列不存在);但 helper 已移除该列 |
| 查询代码依赖复合 PK 顺序 | 无法发现 | 现在可被发现(如果查询假设 `ORDER BY id` 但生产是 `ORDER BY conversation_id, segment_index`,会暴露) |
| FK CASCADE bug | 无法发现 | 可被发现(若测试 DELETE 父行,segment 应自动删) |

## 与 `chat_history_integration_tests.rs` 的对齐度

| 维度 | `chat_history_integration_tests.rs` | 本任务后 `history_search/store.rs` |
|---|---|---|
| 建表 | `chat_history_migrations().to_latest(&mut conn)` | 同 |
| FK pragma | `conn.pragma_update(None, "foreign_keys", "ON")` | 同 |
| chatHistorySegment INSERT 列 | 7 列(`conversation_id, segment_index, segment_id, messages_json, message_count, created_at, updated_at`) | 同(helper 内同样 7 列 + `summary_json = NULL`) |
| Helper 化 | `write_history_fixture` 封装完整 fixture | `seed_conversation` + `seed_segment` 分细粒度 helper(因为 history_search 测试场景更碎) |

## 测试策略

- **不删任何现有测试** —— 21 个测试断言全部保留。
- **不增新 fixture 数据** —— 仅 schema 与 INSERT 形式改变。
- **新增 1 个哨兵测试** —— `setup_uses_real_migration_schema`。
- 跑 `cargo test --lib history_search`(目标 22/22)、`cargo test --lib`(目标 244/244,原 243 + 新 1)、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`。

## 兼容性

- 不改任何生产代码 → 对运行时行为零影响。
- 不改 schema 迁移文件 → 不影响已有用户数据库。
- 仅改测试模块 → `cargo build --release` 产物字节级一致。

## 详细步骤

见 `implement.md`。
