# Implement: Memory FTS Dead Code Fix

## 执行顺序

每个步骤独立可验证;每完成一组运行对应的 lint/test 命令;失败回到该步骤。

### 步骤 1:对齐 `MATCH_FIELDS` 顺序(独立小改)

**改动**: `src-tauri/src/services/memory/store.rs:799`

```rust
// 旧
const MATCH_FIELDS: &[&str] = &["slug", "description", "alias", "body", "source-quote"];
// 新(与 domain/memory.ts MEMORY_MATCH_FIELDS 对齐)
const MATCH_FIELDS: &[&str] = &["slug", "description", "body", "alias", "source-quote"];
```

同步改 `create_match` (line 942-962) 内 candidates 数组顺序,使 slug → description → body → alias → source-quote。

**验证**:
- `cargo build` 成功
- 现有 memory 测试若有断言 alias-before-body 顺序,需翻转(检查 `store.rs` 测试段)
- `cargo test --lib memory::` 全绿

**Commit 候选**: `fix(memory): align MATCH_FIELDS order with domain (body before alias)`

---

### 步骤 2:新增 FTS 查询函数

**改动**: `src-tauri/src/services/memory/store.rs`,在 `collect_browse_candidates` 附近新增:

```rust
const FTS_MATCH_LIMIT: usize = 1000;

fn select_fts_match_slugs(conn: &Connection, normalized_query: &str) -> Result<Vec<String>> {
    let pattern = normalized_query;  // trigram 接受裸子串
    let mut stmt = conn
        .prepare(
            "SELECT slug FROM memory_fts_tri
             WHERE text MATCH ?
             ORDER BY rank
             LIMIT ?",
        )
        .context("prepare Memory FTS tri match statement")?;
    let rows = stmt
        .query_map(params![pattern, FTS_MATCH_LIMIT as i64], |row| row.get::<_, String>(0))
        .context("query Memory FTS tri match slugs")?;
    let mut slugs = Vec::new();
    for row in rows {
        slugs.push(row.context("read Memory FTS slug")?);
    }
    Ok(slugs)
}
```

错误分类:在调用处将 `rusqlite::Error::SqliteFailure` 转为 `ServiceError::validation("query", ...)`。

**验证**:
- `cargo build`
- 暂无独立测试,在步骤 5 整体测试覆盖

---

### 步骤 3:重构 `collect_browse_candidates` 分支化

**改动**: 拆分为两个函数,主入口根据 query 选择路径。

```rust
fn collect_browse_candidates(
    store: &MemoryStore,
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
    normalized_query: &str,
) -> Result<Vec<BrowseCandidate>> {
    if normalized_query.is_empty() {
        collect_browse_no_query(conn, workspace_path, scope_filter, type_filter)
    } else {
        collect_browse_with_query(store, conn, workspace_path, scope_filter, type_filter, normalized_query)
    }
}
```

#### 3a. `collect_browse_no_query`

```rust
fn collect_browse_no_query(
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
) -> Result<Vec<BrowseCandidate>> {
    // 单 SQL:scope/type 过滤 + workspace_path 条件 + ORDER BY updated_at DESC, slug ASC
    // 使用 idx_memory_meta_scope_type_updated_at 索引
    // 不读 body(BrowseCandidate.body = String::new())
    // aliases 仍解析(用于 detail 切换,但 summary 不暴露 alias match)
}
```

#### 3b. `collect_browse_with_query`

```rust
fn collect_browse_with_query(
    store: &MemoryStore,
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
    normalized_query: &str,
) -> Result<Vec<BrowseCandidate>> {
    let fts_slugs = select_fts_match_slugs(conn, normalized_query)?;
    if fts_slugs.is_empty() {
        return Ok(Vec::new());
    }
    // SELECT FROM memory_meta WHERE slug IN (fts_slugs) AND scope/type filter
    // 然后 Rust 端做 workspace_path 可见性过滤 + field-priority match + excerpt
    // body 仅在此刻读取(对命中 FTS 的 candidate)
}
```

**验证**:
- `cargo build`、`cargo clippy -D warnings`
- 现有测试在改完后会失败一部分(因行为变化),先记录失败用例

---

### 步骤 4:重构 `compute_field_priority_match`(替代 `create_match`)

**改动**: 重命名 + body 显式参数化(避免重复读 body)。

```rust
fn compute_field_priority_match(
    row: &MemoryRow,
    body: &str,
    aliases: &[String],
    source_quote: Option<&str>,
    normalized_query: &str,
) -> Option<(String, String)> {
    // 顺序:slug → description → body → alias → source-quote
    // 与 domain MEMORY_MATCH_FIELDS 一致
}
```

`project_browse_item` / `project_browse_match` 调用更新,确保 body 不重复读。

`create_match` 与 `BrowseCandidate.body` 字段保留(供排序辅助用),但内部走新函数。

---

### 步骤 5:新增测试用例

**文件**: `src-tauri/src/services/memory/store.rs` 的 `#[cfg(test)]` 段。

按 design.md "测试策略" 的 10 条 Rust 单元测试逐一实现。fixture 用 `tempdir` + 真实 `MemoryStore::open_at` + `chat_history_migrations().to_latest()` 模式(对齐 conversation/transcript store 测试基线,审计 P0 #4 的同类问题)。

**关键测试代码骨架**:

```rust
#[test]
fn browse_no_query_does_not_read_body() -> anyhow::Result<()> {
    let tmp = tempdir()?;
    let store = MemoryStore::open_at(tmp.path().to_path_buf())?;
    store.create(...)?;  // 3 条 memory
    let conn = store.connection();
    let candidates = collect_browse_candidates(
        &store, conn, "ws", "all", "all", ""
    )?;
    assert_eq!(candidates.len(), 3);
    // 验证 body 文件读取计数 = 0
    // (需要引入 ReadCounter wrapper 或测试专用 hook)
    Ok(())
}
```

**body 读取计数策略**:在 `MemoryStore` 加 `#[cfg(test)] read_count: AtomicU32`(默认 0,`read_body_for_match` 自增),测试断言计数。或采用更清洁的 trait 抽象,design 阶段已选简单方案。

**验证**:
- `cargo test --lib memory::` 全绿
- 包括新增 10 条 + 修复后现有测试

---

### 步骤 6:Mock parity 测试

**文件**: `src/mocks/MockMemoryStore.test.ts`

新增 `mock_rust_parity_field_priority`:
- Fixture:5 条 memory(slug-match / description-match / body-match / alias-match / source-quote-match)
- 断言:Mock browse 返回的 sorted IDs + match.field + match.excerpt 与 Rust 测试镜像

由于 Mock 用 `domain/memory.ts::createMemoryMatch`,只要 Rust 端 `MATCH_FIELDS` 顺序对齐(步骤 1),Parity 自动成立。本测试是验证性回归,不需新 Mock 代码。

**验证**:
- `pnpm test --run MockMemoryStore` 全绿

---

### 步骤 7:BACKEND_ROADMAP.md 备注

**文件**: `BACKEND_ROADMAP.md`

在 Task 3.1.1 状态字段附加备注:

```markdown
**状态**：已完成（2026-07-29; FTS query activated 2026-08-03）
```

或在"实际交付"段加一行:

```markdown
- **2026-08-03 修订**: browse 实际接入 memory_fts_tri MATCH,移除内存子串匹配与无查询路径的 body 文件读取,对齐 MATCH_FIELDS 顺序与 domain。
```

---

### 步骤 8:全门禁

```bash
# Rust
cd src-tauri && cargo fmt --check
cd src-tauri && cargo clippy -D warnings
cd src-tauri && cargo test

# TS
pnpm test --run
pnpm build
pnpm check:security
pnpm check:hardcoding
```

全绿后进入 Phase 3.3 spec update。

---

## 验证命令汇总

| 步骤 | 命令 | 通过标准 |
|---|---|---|
| 1 | `cargo build` | 编译成功 |
| 1 | `cargo test --lib memory::` | 现有测试通过(若失败,翻转 alias/body 顺序断言) |
| 2-4 | `cargo build && cargo clippy -D warnings` | 无 warning |
| 5 | `cargo test --lib memory::` | 新增 10 条 + 现有测试全绿 |
| 6 | `pnpm test --run MockMemoryStore` | Parity 测试 + 现有测试全绿 |
| 8 | 全门禁 | 所有命令 0 退出码 |

## Rollback Points

- 步骤 1 后:独立 commit,可单独 revert
- 步骤 2-4 后:可整体 revert(尚未跑测试,行为未稳定)
- 步骤 5-6 后:测试驱动,稳定点
- 步骤 8 后:可交付

## Out-of-band 注意

- 步骤 5 中"body 读取计数"若实现复杂,可降级为间接验证(例如:用 `strace`/`fs::read` mock 在测试环境),但 design 决策为 `AtomicU32` 计数
- 步骤 6 的 fixture 与步骤 5 的 Rust fixture 必须**严格镜像**,否则 parity 测试无意义。fixture 文档化在 design.md "测试策略" 中
- 若发现 FTS row stale 影响测试稳定性,记录在 `research/fts-stale-row.md`(可选),follow-up 任务跟踪
