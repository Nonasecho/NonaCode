# Design: Memory FTS Dead Code Fix

## 决策摘要

| Open Question | 决策 | 理由 |
|---|---|---|
| 排序策略 | 保留"字段优先级"语义 | bug fix 任务,最小化行为变更 |
| FTS 表选择 | `memory_fts_tri` (trigram) | 与原 `String::find` 子串语义最近;中文/混合字符友好 |
| excerpt 来源 | 应用层手工截取(保留 `matching_excerpt`) | 避免 FTS5 `snippet()` 在 Mock 端难以对齐 |
| Mock parity | 对齐 Rust `MATCH_FIELDS` 与 domain `MEMORY_MATCH_FIELDS`(body 在 alias 前) | domain 是契约源;当前 Rust 实现顺序有 bug |
| 顺手修复 | `MATCH_FIELDS` 顺序对齐 | 否则 parity 测试无法落地 |

## 当前架构回顾

### 数据流(现状)

```
browse(input)
  → collect_browse_candidates
      SELECT * FROM memory_meta  // 全表扫
      for each row:
        if visible(workspace):                   // 内存过滤
          if scope/type match:                   // 内存过滤
            body = read_body_for_browse(row)     // 同步 fs::read_to_string (P0!)
            if query:
              if create_match(候选, query):      // String::find 内存子串
                push
      sort_by(field_priority, updated_at DESC, slug ASC)
```

### 问题点

1. `SELECT * FROM memory_meta` 无 WHERE — 全表扫
2. 每行 `fs::read_to_string` — N 次 IO,N=目录条目数
3. `String::find` 内存子串 — FTS 表完全没用
4. FTS 表 `upsert_fts_rows` 在 create/update 时维护,但 `MATCH` 永远不查询

## 目标架构

### 数据流(目标)

```
browse(input)
  validate input
  read catalogRevision; reject stale cursor

  if query empty:
    candidates = SELECT FROM memory_meta
                 WHERE scope IN (...) AND type = ? AND (workspace_path = ? OR scope = 'global')
                 ORDER BY updated_at DESC, slug ASC
    // 单 SQL,使用 idx_memory_meta_scope_type_updated_at 索引
    // 不读 body

  if query present:
    fts_slugs = SELECT slug FROM memory_fts_tri WHERE text MATCH ?
                ORDER BY rank
                LIMIT <some safe bound, e.g. 1000>
    // trigram tokenizer 子串匹配

    candidates = SELECT FROM memory_meta WHERE slug IN (fts_slugs)
                 AND scope/type/workspace 过滤

    for each candidate:
      excerpt_field = compute_field_priority_match(candidate, query)
      // 顺序:slug → description → body → alias → source-quote
      // body 此刻才读 fs (仅对 FTS 命中的 candidate,典型 N << catalog size)
      // alias 解析 JSON

    sort_by(field_priority, updated_at DESC, slug ASC)

  paginate(offset, limit)
  build DTOs
```

### 关键不变量

- **scope 隔离**:global 总可见,project 仅当 canonical workspace_path 匹配。FTS 表无 scope 列,所以 scope 过滤在 memory_meta JOIN 之后做。
- **catalogRevision cursor**:`catalogRevision:offset` 不变。stale cursor 拒绝。
- **total**:有 query 时 = (FTS 命中 ∩ scope/type/workspace 过滤) 的数量;无 query 时 = (scope/type/workspace 过滤) 的数量。
- **错误分类**:FTS 语法错误 → `ServiceError::validation("query", ...)`;FTS 损坏 row → 跳过(不 panic,不污染结果)。

## FTS5 实现细节

### trigram tokenizer 选择

`memory_fts_tri` 已有 `tokenize='trigram'`。优点:
- "连接池" → 三元组 [`连接`,`接池`] 匹配;与 `String::find` 子串语义最接近
- 大小写不敏感(trigram 默认)
- 中文/日文/混合字符友好

`memory_fts` (unicode61) 保留不动 — 不在本任务使用,但维护代码(`upsert_fts_rows`)继续维护两张表,避免破坏后续可能改用 unicode61 的灵活度。

### FTS MATCH 查询模板

```sql
SELECT slug FROM memory_fts_tri
WHERE text MATCH ?
ORDER BY rank
LIMIT ?
```

- `?` = 用户 normalized query(已 lowercase)
- `LIMIT` = 安全上界(防止意外大结果集),典型 1000;若超过,前端应缩小查询
- trigram MATCH 接受裸字符串(`MATCH 'db'`),无需 FTS5-1 风格的 OR/AND 操作符,符合用户输入直接传递的安全性要求
- 错误处理:`rusqlite::Error::SqliteFailure` with `SQLITE_ERROR` → `ServiceError::validation("query", "query syntax rejected")`

### 字段优先级与 excerpt 计算

FTS5 返回 slug 命中集合,但**不直接告诉"哪个字段先匹配"**。我们在 Rust 应用层计算:

```rust
fn compute_field_priority_match(
    row: &MemoryRow,
    body: &str,             // 仅对 FTS 命中行读取
    aliases: &[String],
    normalized_query: &str,
) -> Option<(String, String)> {
    // 顺序:slug → description → body → alias → source-quote (与 domain 对齐)
    let candidates: [(&str, &str); 5] = [
        ("slug", &row.slug),
        ("description", &row.description),
        ("body", body),
        ("alias", aliases.first().map(|s| s.as_str()).unwrap_or("")),
        ("source-quote", row.source_quote.as_deref().unwrap_or("")),
    ];
    for (field, value) in candidates {
        if let Some(excerpt) = matching_excerpt(value, normalized_query) {
            return Some((field.to_string(), excerpt));
        }
    }
    None
}
```

`matching_excerpt` 逻辑保持不变(已在 Rust 端实现,正确)。

### body 读取边界

- **无 query 路径**:完全不读 body(browse summary 不暴露 body,符合 R1)
- **有 query 路径**:仅对 FTS 命中的 candidate 读 body(典型 N ≪ 目录大小)
- 单次 `fs::read_to_string` 仍接受 `unwrap_or_default()` 行为(损坏 body 返回空字符串,继续匹配其它字段),但应在 `read_body_for_match` 中显式记录警告(日志,非 panic)

## 兼容性

### Migration

**不需要新 migration**。`memory_fts_tri` 表 schema 不变,本任务仅改查询路径。

### FTS row stale 问题

Phase 3 审计另指出:`remove_fts_rows` 按 slug 删除,但 slug 在不同 scope 可重用,导致 FTS row 可能比 memory_meta row 存活更久。**本任务接受这个 stale 风险**(容忍策略),原因:

1. FTS stale row 最多导致一次"幽灵命中" → JOIN memory_meta 找不到对应 row → 自然过滤掉
2. slug 在不同 scope 复用是边缘场景
3. 真正修复 slug 唯一性需要 schema 变更(scope_key 加入 PK),超本任务范围
4. 现有 `remove_fts_rows` 的 else 分支(line 1329)清理 orphan row,作为兜底

**但**需要在 design 中记录:若发现幽灵命中率高,follow-up 任务应将 FTS row 与 memory_meta row 通过 rowid 关联(需 migration)。

### Mock parity

#### 当前 Mock parity bug

- Rust `MATCH_FIELDS = [slug, description, alias, body, source-quote]` (store.rs:799)
- domain `MEMORY_MATCH_FIELDS = [slug, description, body, alias, source-quote]` (memory.ts:24)
- **alias 和 body 顺序不一致**

#### 修复

将 Rust `MATCH_FIELDS` 改为 `[slug, description, body, alias, source-quote]`,与 domain 对齐。理由:
- domain 是契约源(Mock 和未来 UI 都引用 domain)
- Rust 当前实现里 `create_match` (line 942-962) 的 candidates 数组顺序恰好与 `MATCH_FIELDS` 一致,但同时修改两处即可
- 现有 Rust 测试若断言"alias 命中优先于 body"需翻转

#### Parity 测试

新增 Rust 单元测试 + Mock 测试,断言:给定 fixture (含 slug-match / description-match / body-match / alias-match / source-quote-match 各一条),Mock 与 Rust 产生**完全相同**的排序与 excerpt。

fixture 设在 `src-tauri/src/services/memory/store.rs` 的 `#[cfg(test)]` 与 `src/mocks/MockMemoryStore.test.ts` 各一份,内容镜像。

## 风险与缓解

| 风险 | 缓解 |
|---|---|
| trigram MATCH 性能在巨大 text 上意外慢 | LIMIT 1000 上界;后续若目录超 1000 条目,follow-up 任务评估 FTS5 prefix index |
| 用户输入含 FTS5 操作符(如未闭合 `"`) | trigram tokenizer 对大多数字面量 permissive,但 FTS5 表达式解析器仍会拒绝未闭合字符串/未配对括号等;`select_fts_match_slugs` 把任何 prepare/query/row 阶段的 rusqlite 错误折叠为 `ServiceError::validation("query", ...)`,前端拿到 400 而不是 500。已用 `browse_fts_syntax_error_returns_validation_error` 锁定该路径。 |
| query < 3 codepoints 时 trigram 无 token 可发 | 接受为 trigram 固有 floor;短查询在生产 Rust 端静默返回空结果,在 Mock 端(`String.find`)仍可能命中 — 这是已知的 parity 分歧。**未在本任务加 `validate_browse_input` 最小长度规则**,理由:(1) 加 validation 会改变 Mock/Rust 公共 contract 并破坏现有 short-query 测试(`MemoryBrowserController.test.ts:37` 等);(2) 真实用户搜索 query 几乎都 ≥3 chars;(3) CJK 1-2 char 查询的"匹配/不匹配"差异在实践中可接受。**Follow-up 任务**(单独跟踪)若产品决定锁紧 contract,可加 `MEMORY_QUERY_MIN_LENGTH = 3` 到 `domain/memory.ts` 与 Rust `validate_browse_input`,并修复受影响的 fixture。 |
| body 文件读取仍可能阻塞 | 仅对 FTS 命中行(典型 ≤ 50)读取;若担心,后续可改 `tokio::fs` 但本任务保持同步(与现有 IO 一致) |
| FTS row stale 导致幽灵命中 | JOIN memory_meta 自然过滤;记录警告日志 |
| 排序变更可能破坏现有用户感知 | "字段优先级 + updated_at DESC + slug ASC" 语义保持不变;唯一变更是 alias↔body 顺序(本身是 bug 修复) |
| Rust 仅检查 `aliases.first()`,Mock 遍历全部 aliases | Phase 3 audit 已发现的预存差异(`create_match` 历史即用 `aliases.first().cloned()`);本任务保持现状,parity fixture 用单 alias 避开。**Follow-up**:统一两端 alias 枚举策略(要么 Rust 遍历全部,要么 Mock 仅取首个),并加多-alias parity fixture。 |

## 测试策略

### Rust 单元测试 (memory/store.rs `#[cfg(test)]`)

1. `browse_no_query_does_not_read_body` — 给定 3 条 memory,browse 返回 summary,验证 body 文件未被读(可用 `ReadCounter` wrapper 或在 `read_body_for_match` 入口计数)。
2. `browse_with_query_uses_fts_match` — 给定 5 条 memory(其中 2 条 body 含 query),browse 返回 2 条,且 excerpt 来自 body 字段。
3. `browse_field_priority_slug_over_description` — slug 与 description 都含 query,断言 field=slug 排在前面。
4. `browse_field_priority_body_over_alias` — body 与 alias 都含 query,断言 field=body 排在前面(确认 alias/body 顺序对齐)。
5. `browse_trigram_matches_chinese_substring` — query="连接",body 含"连接池配置",断言命中。
6. `browse_trigram_does_not_match_word_boundary` — query="db",description="mongodb tips",**不**命中(trigram 子串 ≠ unicode61 词级;这与原 String::find 语义一致 — mongodb 含子串 "db",实际会命中,这是 trigram 的预期行为)。
7. `browse_fts_syntax_error_returns_validation_error` — 注入非法 query(如 `"`),验证返回 `ServiceError::Validation { field: "query", .. }`。
8. `browse_stale_fts_row_filtered_by_join` — 手工插入 FTS row 无对应 memory_meta,browse 不返回该 slug,不 panic。
9. `browse_cursor_pagination_with_query` — 50 条 memory + query 命中 25 条,limit=10,翻 3 页 + total=25。
10. `browse_workspace_scope_isolation_with_fts` — global + project(workspace A) + project(workspace B) 各 1 条;query 命中全部 3 条;workspace A 视角下应见 2 条(global + A)。

### Mock 测试 (MockMemoryStore.test.ts)

1. 复用上述 fixture(镜像)
2. 新增 `mock_rust_parity_field_priority` — 给定相同 fixture,断言 Mock 返回的 (sorted IDs, field, excerpt) 与 Rust 测试相同

### 集成测试 (memory_integration_tests.rs)

现有 `memory_integration_tests.rs:25` 的 search 步骤不变,继续验证 create→organize→apply→search→clear 流程。

## 性能验证

非门禁要求,但 design 中记录预期:

- 目录 500 条目 + 高选择性 query(命中 5 条):
  - 旧:500 次 fs::read_to_string + 500 次内存子串 = ~500ms (假设每次 IO 1ms)
  - 新:1 次 FTS MATCH (含 rank sort) + 5 次 fs::read_to_string = ~10ms
- 目录 500 条目 + 无 query:
  - 旧:500 次 fs::read_to_string(因为 collect_browse_candidates 不分有无 query 都读 body)
  - 新:0 次 fs::read_to_string

## 实现步骤(详见 implement.md)

1. 修复 `MATCH_FIELDS` 顺序对齐(独立小改动,可单独 commit)
2. 重构 `collect_browse_candidates` 为两个分支(no_query / has_query)
3. 新增 FTS 查询函数 `select_fts_match_slugs`
4. 重构 `compute_field_priority_match`(替代 `create_match`)
5. 移除 `read_body_for_browse`,新增 `read_body_for_match`(仅用于命中行)
6. 更新 `MockMemoryBrowserService` 行为(若 Mock 端逻辑需要 — 主要是 domain 顺序已对齐,Mock 自动跟随)
7. 新增/更新测试
8. BACKEND_ROADMAP.md 备注

## Rollback

- 全部改动在 `memory/store.rs` 与测试文件内
- 无 migration,无 contract 变更
- 单 commit 回滚即可
