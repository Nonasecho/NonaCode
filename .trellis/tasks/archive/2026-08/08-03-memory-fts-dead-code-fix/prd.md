# Memory FTS Dead Code Fix (Task 3.1.1 P0)

## Goal

让 `MemoryStore::browse` 在有查询时实际使用 `memory_fts` / `memory_fts_tri` 表(SQLite FTS5 `MATCH` 谓词),替换当前"把所有 `memory_meta` 行拉到内存 + 每行同步 `fs::read_to_string` + `String::find` 子串匹配"的实现。这是 Task 3.1.1 "tri-gram/FTS 查询" 验收项的真实交付,也是 Phase 3 审计 P0 #1。

无查询时/browse 列表场景继续走 `memory_meta` 索引扫描,**不再读 body 文件**(browse summary 按 R1 不应暴露 body)。

## Background

- 当前实现位于 `src-tauri/src/services/memory/store.rs:884-935` (`collect_browse_candidates`) + `:942-977` (`create_match` / `matching_excerpt`)。
- FTS 表已存在且被写入维护(`upsert_fts_rows:1289`、`remove_fts_rows:1316`,create/update/delete 均串联),但**从未被查询** — 全文 `MATCH` 唯一命中是 FTS5 DDL 本身。
- 性能症状:目录 500 条目时,browse 会同步读 500 个 body 文件 + 内存子串匹配,O(N) 阻塞 IPC。
- 现有 browse 排序语义:**有查询时**按"匹配字段优先级"(slug > description > alias > body > source-quote)再 slug-升序;**无查询时**slug-升序。 excerpt 是 bounded substring (`MATCH_EXCERPT_MAX_LENGTH`),围绕首个匹配位置。
- Mock 端 `MockMemoryBrowserService` 也有自己的子串匹配逻辑,需要保证 parity。

## Confirmed Boundary

### In-scope
- `MemoryStore::browse` Rust 端重构 — 无查询走 `memory_meta` 索引扫描,有查询走 FTS MATCH。
- `memory_fts` (unicode61,description/body/aliases 列) 与 `memory_fts_tri` (trigram,text 列) 的查询使用策略。
- 移除 browse 路径上的 `read_body_for_browse` 调用 — browse summary 不暴露 body,excerpt 由 FTS 提供。
- Browse 排序与 excerpt 行为对齐当前 observable 语义(或在 design.md 中显式重定义并更新测试)。
- Mock parity 校正:更新 `MockMemoryBrowserService` 让其排序/excerpt 与新 Rust 行为一致,或显式定义允许差异。
- 单元测试覆盖:FTS MATCH 路径、scope/type filter 与 FTS 联合、无查询路径、cursor 分页、损坏 FTS 行处理。

### Out-of-scope
- **`memory_meta.id` UNIQUE INDEX 添加**(P1 #2,迁移 005)— 单独任务。
- **Memory `update` body 与元数据原子性**(Phase 3 #3)— 单独任务。
- **MemoryOrganizer 行为变更** — organizer 复用 memory store 但其查询面是 settings/history,不涉及 browse。
- 新 contract 方法、新 IPC command、新 capability。
- FTS 表 schema 变更(现有 schema 应足够;若 design 阶段发现需要 columns/scope 标记,提出迁移但不在本任务实现)。

## Requirements

### R1. Browse with FTS query when query is present

- 当 `MemoryBrowseInput.normalizedQuery` 非空时,使用 SQLite FTS5 `MATCH` 谓词查询 `memory_fts_tri` (trigram,子串匹配语义)或 `memory_fts` (unicode61,词级匹配),而非内存 `String::find`。
- FTS 查询必须与 scope/type/workspace 过滤联合(SQL `WHERE` 或后过滤),且 workspace 可见性规则与现有一致(global 总可见,project 仅匹配 workspace_path)。
- 排序:可保留当前"字段优先级"语义(通过多次 FTS 查询或 rank+field 投影),或改用 FTS5 bm25 rank — **由 design.md 决策**,但必须可观察、可测试、与 Mock 一致。
- excerpt 由 FTS 提供(`highlight()` 或 `snippet()` 函数),保留 `MATCH_EXCERPT_MAX_LENGTH` 边界语义。
- body 文件**不再在 browse 路径读取**;summary DTO 中的 match.excerpt 来自 FTS snippet 或 description/alias 投影。

### R2. Browse without query uses memory_meta index

- 当 `normalizedQuery` 为空时,基于 `memory_meta` 现有索引 `idx_memory_meta_scope_type_updated_at` (scope, type, updated_at DESC) 做过滤 + 排序,不再读 body。
- summary projection 不变(无 match.excerpt)。
- 分页 cursor 语义不变(catalogRevision:offset)。

### R3. Cursor, pagination, total

- `catalogRevision:offset` cursor + 陈旧 cursor 拒绝语义保持不变。
- `total` 仍反映 filter 后、pagination 前的总数(FTS 路径下用 `COUNT(*)` 子查询或独立 count 语句)。
- `nextCursor` 在末尾返回 null。

### R4. Mock parity

- `MockMemoryBrowserService` 必须与新 Rust 行为对齐:排序键、excerpt 长度、scope 过滤、空查询/有查询分支。
- 现有 Mock 测试 (`MockMemoryBrowserService.test.ts`) 若断言了"内存子串匹配"特有行为,需更新;新增"FTS 行为对齐"测试用例(给定 fixture,Mock 顺序 == Rust 顺序)。

### R5. Resilience

- FTS 表与 memory_meta 不同步时(legacy 数据、损坏 row),browse 不得 panic 或泄漏内部错误;按现有 ServiceError 分类返回。
- FTS 查询语法错误(用户输入) → ValidationError("query"),不暴露 SQL 错误细节。
- 空 FTS 表 + 有查询 → 返回空结果,不报错。

### R6. Quality gates

- `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` 全绿。
- `pnpm test --run`, `pnpm build`, `pnpm check:security` 全绿。
- 新增/更新的 Rust 测试覆盖:无查询路径、有查询路径(含 trigram 子串、unicode61 词级)、scope/type/workspace filter 与 FTS 联合、cursor、空 FTS 表、损坏 FTS row、Mock/Rust 顺序一致性。
- BACKEND_ROADMAP.md:在 Task 3.1.1 状态字段附加"FTS query activated (2026-08-03)" 备注。

## Acceptance Criteria

- [ ] `browse` 在有查询时使用 FTS `MATCH`(grep `MATCH` 在 memory/store.rs 命中实际查询语句,非 DDL)。
- [ ] `browse` 在无查询时不再调用 `read_body_for_browse` 或任何 body 文件读取。
- [ ] 单元测试验证目录 500 条目 + 有查询时,不再触发 500 次 `fs::read_to_string` (可用计数 mock 或测试 trait 验证)。
- [ ] Mock 与 Rust 对相同 fixture 产生相同的 (sorted IDs, excerpts) — 新增 parity 测试。
- [ ] `memory_fts` / `memory_fts_tri` 不再是只写表(grep `MATCH ... memory_fts` 命中查询)。
- [ ] 所有质量门禁全绿(见 R6)。
- [ ] design.md 记录排序/excerpt 决策与 Mock parity 策略。

## Out of Scope

- `memory_meta.id` UNIQUE INDEX(单独任务)。
- Memory `update` body 原子性(单独任务)。
- MemoryOrganizer 重构。
- 任何 contract 变更。
- FTS schema 变更(除非 design 阶段证明必须)。

## Dependencies

- 无前置任务依赖。Task 3.1.1 已完成本任务的 baseline 实现,本任务补齐其 P0 缺陷。
- 后续 Task 3.2.x 复用 memory store 的读取面,本任务不应改变 organizer 已使用的内部 API(若必须改变,在 design.md 标注)。

## Open Questions (resolved in design.md)

1. **排序策略**:保留"字段优先级 (slug > description > alias > body > source-quote)"语义,还是改用 FTS5 bm25 rank?前者要求多次 FTS 查询或自定义投影,后者更简单但行为变更。
2. **FTS 表选择**:trigram (`memory_fts_tri`,子串匹配,与原 `String::find` 语义最近) 还是 unicode61 (`memory_fts`,词级)?或两者联合?
3. **excerpt 来源**:SQLite FTS5 `highlight()` / `snippet()` 还是手工截取?前者自动,后者更可控。
4. **Mock parity 范围**:Mock 是否要真正模拟 FTS 行为,还是仅保证 observable 排序/excerpt 一致?
