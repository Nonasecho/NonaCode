# Implement — History Search Test Schema Divergence (Task 1.3.1 P0)

执行顺序严格 Step 1 → Step 6。每步独立提交。

## Step 1 — 重写 `setup_test_db`

**文件**:`src-tauri/src/services/history_search/store.rs:496-550`

**改动**:用 `chat_history_migrations().to_latest` 替代手工 CREATE TABLE 链。同时启用 `PRAGMA foreign_keys = ON`。

替换前:
```rust
fn setup_test_db() -> Arc<Mutex<Connection>> {
    let conn = Connection::open_in_memory().unwrap();
    // Create chatHistory table
    conn.execute("CREATE TABLE chatHistory (...) ", []).unwrap();
    // Create FTS table
    conn.execute("CREATE VIRTUAL TABLE chatHistoryMessageFts ...", []).unwrap();
    // Create chatHistorySegment table
    conn.execute("CREATE TABLE chatHistorySegment (...) ", []).unwrap();
    Arc::new(Mutex::new(conn))
}
```

替换后:
```rust
fn setup_test_db() -> Arc<Mutex<Connection>> {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.pragma_update(None, "foreign_keys", "ON")
        .expect("enable foreign_keys pragma on test db");
    crate::db::migrations::chat_history_migrations()
        .to_latest(&mut conn)
        .expect("apply chat_history migrations on in-memory test db");
    Arc::new(Mutex::new(conn))
}
```

**验收**:`cargo check` 与 `cargo check --tests` 通过。注意此时如果跑 `cargo test --lib history_search`,大量测试会因为 `INSERT INTO chatHistory (id, cwd, cwd_key, title)` 缺 `provider_id`/`model`/`created_at`/`updated_at` 而**失败** —— 这是预期,Step 2-4 修复。

**Commit**:`refactor(history_search/tests): use real migrations in setup_test_db`

## Step 2 — 新增 `seed_conversation` 与 `seed_segment` helper

**文件**:`src-tauri/src/services/history_search/store.rs`,紧邻 `setup_test_db` 之后(line ~550)。

照搬 design.md 中两个 helper 的代码片段。注意:
- `seed_conversation` 写 `provider_id='test-provider'`、`model='test-model'` 字面量。
- `seed_segment` 不含 `id` 与 `cwd` 列(关键!)。
- 两者都用 `.expect(...)` 而非 `?`(测试风格一致)。
- 参数顺序与 design.md 完全一致。

**验收**:`cargo check --tests` 通过。Helper 暂未被调用,clippy 可能 warning `unused` —— Step 3-4 调用后消除。

**不单独 commit**,与 Step 3-4 合并。

## Step 3 — 重写所有 `INSERT INTO chatHistory` 调用

**文件**:`src-tauri/src/services/history_search/store.rs`

**目标**:17 处 `INSERT INTO chatHistory (id, cwd, cwd_key, title) VALUES (?, ?, ?, ?)` + `.unwrap()` 改为 `seed_conversation(&c, id, cwd, cwd_key, title, created_at, updated_at)`。

**位置**(grep 结果):line 578, 705, 764, 853, 858, 923, 973, 1038, 1043, 1110, 1204, 1234, 1268, 1301, 1333, 1367, 1372。

**改造模板**(逐处):
```rust
// 之前
c.execute(
    "INSERT INTO chatHistory (id, cwd, cwd_key, title) VALUES (?, ?, ?, ?)",
    params!["conv1", &workspace, &cwd_key, "Test Conversation"],
)
.unwrap();

// 之后(若原文没有时间戳字面量,用 "2024-01-01T00:00:00Z" 作为默认;若同测试后续 segment insert 有时间戳,沿用)
seed_conversation(
    &c,
    "conv1",
    &workspace,
    &cwd_key,
    "Test Conversation",
    "2024-01-01T00:00:00Z",
    "2024-01-01T00:00:00Z",
);
```

**关键决策**:`created_at`/`updated_at` 字面量从同一测试的相邻 segment INSERT 中读取,确保外键 JOIN 时时间一致(虽然 store 查询不强依赖时间,但保持数据自洽)。若相邻 segment 也用 `"2024-01-01T00:00:00Z"`,直接复用;否则按 segment 实际值传。

**验收**:`cargo check --tests` 通过。仍有一堆 chatHistorySegment INSERT 未改,跑测试依然失败。

**不单独 commit**,与 Step 2+4 合并。

## Step 4 — 重写所有 `INSERT INTO chatHistorySegment` 调用

**文件**:`src-tauri/src/services/history_search/store.rs`

**目标**:9 处 `INSERT INTO chatHistorySegment (id, conversation_id, segment_index, segment_id, cwd, messages_json, message_count, created_at, updated_at) VALUES (...)` 改为 `seed_segment(&c, conversation_id, segment_index, segment_id, messages_json, message_count, created_at, updated_at)`。

**位置**:line 605, 1122, 1211, 1246, 1279, 1312, 1344, 1379, 1385。

**改造模板**:
```rust
// 之前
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

// 之后(注意:不再传 id="segment-row-1" 与 cwd=&workspace)
seed_segment(
    &c,
    "conv1",
    0,
    "seg1",
    r#"[{"id":"msg1",...}]"#,
    1,
    "2024-01-01T00:00:00Z",
    "2024-01-01T00:00:00Z",
);
```

**验收**:`cargo test --lib history_search` 全绿(22 个测试;若某个测试失败,通常是漏改的 INSERT 或字段顺序错位,按报错逐处修)。

**Commit**(Step 2+3+4 合并):`refactor(history_search/tests): align INSERT statements with production schema`

## Step 5 — 新增哨兵测试

**文件**:`src-tauri/src/services/history_search/store.rs`,追加在最后一个 `#[test]` 之后(line ~1395)。

照搬 design.md 中 `setup_uses_real_migration_schema` 测试代码。

**验收**:`cargo test --lib history_search::tests::setup_uses_real_migration_schema` 单测通过,且 `cargo test --lib history_search` 22/22。

**Commit**:`test(history_search): guard against schema divergence regression`

## Step 6 — 质量门禁 + 验证代理

**本地门禁**:
1. `cargo fmt --check` — 若失败先 `cargo fmt`。
2. `cargo clippy --all-targets -- -D warnings`。
3. `cargo test --lib history_search` — 22/22。
4. `cargo test --lib` — 244/244 全绿(原 243 + 新 1 哨兵)。
5. (可选)`pnpm test --run` 跑前端,过滤 `AppShell.test.tsx:4237` 已知失败。

**BACKEND_ROADMAP.md**:Task 1.3.1 加 P0 fix 备注(找 Task 1.3.1 行 → 末尾追加备注)。

**Commit**:`docs(backend-roadmap): annotate Task 1.3.1 with P0 schema-divergence fix`

**验证代理**:`subagent_type="verification"` 独立确认:
- `setup_test_db` 调 `chat_history_migrations().to_latest` + `PRAGMA foreign_keys=ON`。
- `seed_conversation` / `seed_segment` helper 存在且签名与 design.md 一致。
- `chatHistorySegment` 表在生产 schema 下存在复合 PK、UNIQUE、FK 约束(用 `sqlite_master` 查询验证)。
- 17 + 9 = 26 处 INSERT 全部改写(grep `INSERT INTO chatHistory ` 应该 0 命中旧字面量,`INSERT INTO chatHistorySegment (` 应该 0 命中 `id,` 开头)。
- 22 个测试 + 244 全套通过。
- BACKEND_ROADMAP.md 备注。

## Step 7 — 归档

`python .trellis/scripts/task.py archive 08-04-history-search-test-schema-divergence --no-commit` → commit 归档移动 → 更新 memory。

## 风险与回滚

| 风险 | 缓解 |
|---|---|
| 测试数据缺 `created_at`/`updated_at` 导致 helper 调用失败 | helper 强制要求这俩参数;调用点传 `"2024-01-01T00:00:00Z"` 即可 |
| FK CASCADE 删除意外 segment 数据 | 每个测试独立 in-memory DB,无跨测试影响;且现有 21 个测试都不 DELETE chatHistory |
| Helper 参数太多,clippy 警告 "too many arguments" | Rust 默认阈值 7;`seed_conversation` 7 个、`seed_segment` 8 个 → 后者可能触发,加 `#[allow(clippy::too_many_arguments)]` 或重构为 struct 输入。**首选重构为 struct**:`SeedConversation { id, cwd, cwd_key, title, created_at, updated_at }` 与 `SeedSegment { ... }` |
| 漏改某处 INSERT | grep `INSERT INTO chatHistory\b` 与 `INSERT INTO chatHistorySegment` 在 step 4 后必须 0 命中(除 helper 内部 SQL 字符串) |

**回滚策略**:每步独立 commit,任何 step 出错可 `git revert <sha>`。最关键的是 Step 2+3+4 合并 commit —— 若发现引入回归,先 revert 该 commit,所有 INSERT 回到字面量形式(仍可工作,只是 schema 不对齐)。

## 执行顺序提醒

按 design.md "决策表" + 本文 Step 1-7:
1. Step 1(独立 commit)
2. Step 2+3+4(一个 commit;helper + 26 处重写)
3. Step 5(独立 commit;哨兵测试)
4. Step 6(若 clippy 触发 too_many_arguments,改为 struct 参数,作为 Step 4 的一部分)
5. Step 6 后半(BACKEND_ROADMAP.md)
6. Step 7(归档 + memory)
