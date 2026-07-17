# Implement：分层记忆架构（Record/结构化记忆/滚动摘要 + Pipeline Ledger）

Task: `07-16-tiered-memory-architecture`

> **Ground Rules 提醒**：对 `LiveAgent-main/` 的引用仅描述"文件路径 + 设计行为"，不含代码片段。本项目代码独立编写。

## 0. 技术栈决议（design 遗留项落地）

技术栈已确认：**Rust + Tauri 2 + React + TypeScript + SQLite + FTS5**。以下遗留项据此落地：

| 遗留项 | design 位置 | 决议 | 理由 |
|---|---|---|---|
| Pipeline Ledger 存储介质 | tiered-memory §5.3 | SQLite 新表，存于 `~/.nonacode/chat-history.sqlite3`（与 chatHistory/subagentRun 同库） | Pipeline Ledger 的 `subagentRunId` 指向同库的 `subagentRun` 表，同库避免跨文件 JOIN |
| 抽取管线 prompt 覆盖范围 | tiered-memory §6.1 | implement Phase 1.5 验证：直接读取 `LiveAgent-main/crates/agent-gui/src/lib/chat/memory/extractionEngine.ts` 确认覆盖范围；无论结论如何，阶段交接走编排器显式写入（不依赖抽取管线） | design §3 已说明两者互补 |
| 合并迁移脚本 SQL | tiered-memory §6.2 | 属于 `workspace-single-thread-search` 任务，不在本任务范围 | design §2.2 ①-④ 已给出代价清单 |
| Pipeline Ledger 查询接口整合 | tiered-memory §6.3 | 属于 `staged-multi-model-workflow` 任务 | UI 汇总视图由编排器消费 |
| Memory 数据目录 | — | `~/.nonacode/memory/`（global/projects/daily 分层），index 在 `~/.nonacode/memory/memory-index.sqlite3` | 对标 LiveAgent `~/.liveagent/memory/` 布局但使用本项目名 |
| Record 层数据库 | — | `~/.nonacode/chat-history.sqlite3` | 对标 LiveAgent `~/.liveagent/chat-history.sqlite3` 但使用本项目名 |
| 应用配置数据库 | — | `~/.nonacode/config.sqlite3` | 全局设置、provider 配置等（本任务暂不建表，后续 task 用） |

## 1. 前置条件（进入 implement 前必须满足）

- [x] `prd.md` 已完成并 reviewed
- [x] `design.md` 已完成并 reviewed
- [ ] 本 `implement.md` 被 user reviewed 并确认
- [x] `implement.jsonl` / `check.jsonl` 各至少 1 条真实条目

## 2. 实施步骤

---

### Phase 0: 项目骨架搭建（NonaCode Tauri 2 应用初始化）

> 这是整个项目的第一个 task，仓库根目录当前不含任何产品代码（仅 `.trellis/` + `AGENTS.md` + `LiveAgent-main/`）。本阶段产出可运行的应用骨架。

#### 0.1 初始化 Tauri 2 + React + Vite + TypeScript 项目

- [x] 在仓库根目录用 `pnpm create tauri-app` 初始化（选 React + TypeScript + Vite 模板）
- [x] 项目名 `nonacode`，window title `NonaCode`
- [x] Tauri app identifier 设为 `com.nonacode.app`
- [x] 验证：`pnpm install` 成功

**预期产物**：`package.json`、`src/`（前端）、`src-tauri/`（后端）、`vite.config.ts`、`tsconfig.json`、`index.html`

#### 0.2 配置核心 Rust 依赖

- [x] `src-tauri/Cargo.toml` 添加：
  - `rusqlite = { version = "0.32", features = ["bundled"] }` — SQLite + FTS5（bundled 编译自带 FTS5 支持）
  - `rusqlite_migration = "1"` — 轻量迁移库（底层也是 `PRAGMA user_version`，自动管理版本跟踪 + 事务包装，省掉手写 runner）
  - `serde = { version = "1", features = ["derive"] }` / `serde_json = "1"`
  - `chrono = { version = "0.4", features = ["serde"] }`
  - `uuid = { version = "1", features = ["v4", "serde"] }`
  - `anyhow = "1"` / `thiserror = "1"`
  - `tracing = "0.1"` / `tracing-subscriber = "0.3"`
  - `tokio = { version = "1", features = ["full"] }` — Tauri 2 异步运行时
- [x] 验证：`cargo check`（在 `src-tauri/` 下）成功

#### 0.3 配置核心前端依赖

- [x] `pnpm add @tanstack/react-virtual` — 虚拟列表（后续 task 用，先装上）
- [x] `pnpm add lucide-react` — 图标库，用于应用侧栏、工具栏、快捷操作、输入框控件
- [x] `pnpm add -D tailwindcss postcss autoprefixer` — 样式框架
- [x] `pnpm tauri install tailwindcss init`（或手动创建 `tailwind.config.js` + `postcss.config.js`）
- [x] 配置 `src/styles/globals.css` 引入 Tailwind 三大指令
- [x] 验证：`pnpm build`（前端构建）成功

#### 0.4 搭建后端模块结构

按"一功能域一模块"的原则组织 Rust 代码：

```
src-tauri/src/
├── main.rs                 # Tauri 应用入口
├── lib.rs                  # 模块注册 + command 注册
├── db/
│   ├── mod.rs              # 数据库模块根
│   ├── connection.rs       # 连接管理（per-domain SQLite 文件 + WAL 模式）
│   └── migrations/         # SQL 迁移文件（按域分组）
│       ├── chat_history/   # → ~/.nonacode/chat-history.sqlite3
│       └── memory/         # → ~/.nonacode/memory/memory-index.sqlite3
├── commands/               # Tauri IPC 命令层（对前端暴露的接口）
│   ├── mod.rs
│   ├── history.rs          # chatHistory 相关命令（本 task 只建骨架）
│   ├── memory.rs           # Memory 相关命令
│   └── ledger.rs           # Pipeline Ledger 相关命令
└── services/               # 业务逻辑层
    ├── mod.rs
    ├── memory/             # Memory store 实现
    │   ├── mod.rs
    │   ├── paths.rs        # 路径计算（scope/type → 文件路径）
    │   ├── store.rs        # CRUD + reconcile
    │   └── schema.rs       # memory_meta 表定义常量
    └── ledger/             # Pipeline Ledger 实现
        ├── mod.rs
        └── store.rs        # CRUD
```

- [x] 创建上述目录和空的 `mod.rs` 文件
- [x] 在 `lib.rs` 中注册所有模块
- [x] 验证：`cargo check` 成功

#### 0.5 配置 .gitignore

- [x] 确保 `.gitignore` 包含：`node_modules/`、`src-tauri/target/`、`dist/`、`*.sqlite3`、`~/.nonacode/`
- [x] **绝不** ignore `LiveAgent-main/`（它是参考源码，需留在仓库中）

#### 🔒 Review Gate R0

| 检查项 | 命令 |
|---|---|
| Rust 编译通过 | `cd src-tauri && cargo check` |
| 前端构建通过 | `pnpm build` |
| Tauri 应用可启动 | `pnpm tauri dev`（显示窗口，无 panic） |
| 目录结构完整 | `db/`、`commands/`、`services/` 模块存在 |

**Rollback**：`git checkout -- .`（恢复到 Phase 0 前的 HEAD），或 `git clean -fd`（清理未跟踪文件）

---

### Phase 1: SQLite 基础设施 + Record 层 Schema

#### 1.1 数据库连接管理器

- [x] 创建 `db/connection.rs`
- [x] 实现 `AppDatabase` 结构体，管理两个 SQLite 文件的连接：
  - `chat_history_path()` → `~/.nonacode/chat-history.sqlite3`
  - `memory_index_path()` → `~/.nonacode/memory/memory-index.sqlite3`
- [x] 首次启动时自动创建 `~/.nonacode/` 目录树
- [x] 启用 WAL 模式：`PRAGMA journal_mode = WAL`（允许并发读 + 单写）
- [x] 启用外键：`PRAGMA foreign_keys = ON`
- [x] 实现 `Tauri State` 管理（应用启动时初始化连接池，注入 Tauri state）
- [ ] 验证：启动 app，检查 `~/.nonacode/` 目录被创建，SQLite 文件存在且可读写

#### 1.2 迁移框架（rusqlite_migration）

- [x] 创建 `db/migrations/` 目录结构（按域分组的 `.sql` 文件）
- [x] 在 `db/migrations/mod.rs` 中为每个域构建 `Migrations` 实例：
  - chat_history 域：`Migrations::new(vec![M::up(include_str!("migrations/chat_history/001_chathistory.sql")), ...])`
  - memory 域：同理独立实例
- [x] 应用启动时（`AppDatabase` 初始化）对每个 SQLite 连接调用 `migrations.to_latest(&mut conn)?`
- [x] `rusqlite_migration` 自动用 `PRAGMA user_version` 跟踪版本、在事务内执行每个迁移、按顺序跳过已应用的
- [x] FTS5 `CREATE VIRTUAL TABLE` 在 SQLite 事务内合法执行（此前"不能在事务内"的担心不成立）
- [x] 验证：新建空数据库 → `to_latest()` → `PRAGMA user_version` 更新到期望值；重复调用 `to_latest()` 幂等无副作用

#### 1.3 Record 层 Schema：chatHistory 域（chat-history.sqlite3）

以下表的字段设计参考 LiveAgent 的 `src-tauri/src/commands/history/history_db.rs` 中的 schema（仅参考字段名/类型/约束，代码独立编写）：

- [x] `001_chathistory.sql`：conversation header 表
  - 字段：`id` (TEXT PK), `title`, `provider_id`, `model` (均 NOT NULL), `session_id`, `cwd`, `context_meta_json`, `active_segment_index` (INT), `total_segment_count` (INT), `total_message_count` (INT), `is_pinned` (BOOL), `pinned_at`, `created_at`, `updated_at`
- [x] `002_chathistory_segment.sql`：消息分段表
  - PK: `(conversation_id, segment_index)`（composite PK）
  - UNIQUE: `(conversation_id, segment_id)`
  - FK: `conversation_id REFERENCES chatHistory(id) ON DELETE CASCADE`
  - 字段：`segment_id` (TEXT), `segment_index` (INT), `summary_json`, `messages_json`, `message_count` (INT), `created_at`, `updated_at`
- [x] `003_chathistory_share.sql`：分享 token 表
  - PK: `conversation_id`
  - FK: `conversation_id REFERENCES chatHistory(id) ON DELETE CASCADE`
  - 字段：`share_token` (TEXT UNIQUE), `shared_at`, `expires_at`
- [x] `004_chathistory_fts.sql`：消息级 FTS5（trigram 分词器）
  - `CREATE VIRTUAL TABLE chatHistoryMessageFts USING fts5(..., tokenize='trigram')`
  - 列：`conversation_id`、`segment_index`、`segment_id`、`message_index`、`message_id`、`role`（**均标记 `UNINDEXED`**）、`title`、`cwd`、`body`（参与匹配）、各类时间戳
  - **关键**：`role` 列允许 `WHERE role = 'user'` 过滤用户消息，供 `workspace-single-thread-search` 复用
- [x] `005_chathistory_segment_fts.sql`：segment 级 FTS5（trigram）
  - 聚合 segment 级文本，不含 `role` 列（segment 粒度无单条消息 role 概念）

#### 1.4 子代理 Schema

参考 LiveAgent `history_db.rs` 中 `subagentIdentity`/`subagentRun`/`subagentRunSegment`/`subagentMessage` 的字段名和约束：

- [x] `006_subagent_identity.sql`：子代理身份表
  - `parent_conversation_id` (TEXT) — 业务外键，**不声明 FK**（与 LiveAgent 一致的设计决策：子代理表不做 DB 级联联）
- [x] `007_subagent_run.sql`：子代理运行记录
  - 字段含 `provider_id`, `model`, `workdir`, `worktree_root`, `branch_name`, `mode`, `status` 等追溯字段
  - `parent_conversation_id` 同上，不声明 FK
- [x] `008_subagent_run_segment.sql`：运行分段
- [x] `009_subagent_message.sql`：子代理消息

#### 1.5 验证抽取管线 prompt 覆盖范围（design §6.1 遗留项）

- [ ] 读取 `LiveAgent-main/crates/agent-gui/src/lib/chat/memory/extractionEngine.ts`
- [ ] 读取 `LiveAgent-main/crates/agent-gui/src/lib/chat/memory/prompts/extraction.ts`（如存在）
- [ ] 确认抽取 prompt 是否覆盖"任务进展类事实"（如"已完成步骤""已知 bug"），还是仅偏"用户偏好/长期反馈"
- [ ] 将结论记录在本 implement.md 底部的"验证结论"节
- [ ] **无论结论如何**：阶段交接产物走编排器显式写入 Memory store，不依赖抽取管线

#### 🔒 Review Gate R1

| 检查项 | 命令 |
|---|---|
| 全部迁移在空数据库上成功执行 | 新建临时 db → 运行迁移器 → 无报错 |
| 所有表/虚拟表存在 | `sqlite3 <db> ".tables"` 列出预期表名 |
| FTS5 trigram tokenizer 可用 | `sqlite3 <db> "SELECT tok(...) FROM chatHistoryMessageFts WHERE tok match 'test'"` 不报错 |
| 外键/级联正确 | 插入测试 conversation + segment → 删除 conversation → segment 级联消失 |
| 子代理表无 FK 约束 | 插入孤儿 subagentRun 行不报 FK 错误（预期行为） |
| `role` 列可过滤 | 插入 user/assistant 各一条 → `WHERE role = 'user'` 只返回 user 行 |

**Rollback**：删除 `~/.nonacode/*.sqlite3`，修复迁移 SQL，重新运行迁移器

---

### Phase 2: Memory Store 实现

> 设计依据：`tiered-memory-architecture/design.md` §3 + §3.1。Memory 内容 = Markdown 文件（唯一真相源），索引 = SQLite FTS5（可重建）。

#### 2.1 路径计算（paths.rs）

参考 LiveAgent `src-tauri/src/services/memory/paths.rs` 的 `path_for()` 行为（路径计算逻辑，不含代码）：

- [ ] 实现 `memory_path(scope, memory_type, slug) -> PathBuf`
  - `global + user` → `~/.nonacode/memory/global/user/<slug>.md`
  - `global + 其他 type` → `~/.nonacode/memory/global/<slug>.md`
  - `project` → `~/.nonacode/memory/projects/<workdir_hash>/<slug>.md`（workdir_hash = cwd 路径的 hash）
  - `daily` → `~/.nonacode/memory/global/daily/<YYYY-MM-DD>.md`
  - `daily 归档` → `~/.nonacode/memory/global/daily/.archive/<年份>/<YYYY-MM-DD>.md`
- [ ] 实现 `trash_path(scope) -> PathBuf` → `<scope_dir>/.trash/`
- [ ] 验证：各种 scope/type/slug 组合的路径输出正确

#### 2.2 Memory 索引 Schema（memory-index.sqlite3）

参考 LiveAgent `src-tauri/src/services/memory/schema.rs` 的表定义：

- [x] `001_memory_meta.sql`：记忆元数据表
  - 字段：`slug` (TEXT PK), `type` (TEXT), `scope` (TEXT), `description` (TEXT), `confidence` (TEXT), `body_path` (TEXT, 相对路径), `source_quote`, `reasoning`, `supersedes` (TEXT), `conflicts_with` (TEXT), `aliases` (TEXT, JSON array), `created_at`, `updated_at`
- [x] `002_memory_fts.sql`：BM25 全文索引（FTS5 unicode61 分词器）
  - 列：`slug` (UNINDEXED), `description`, `body`, `aliases`
- [x] `003_memory_fts_tri.sql`：trigram 索引（FTS5 trigram 分词器，用于中文模糊匹配）
  - 列：`slug` (UNINDEXED), `text`（description + body + aliases 拼接）

#### 2.3 Memory CRUD（store.rs）

- [ ] `write_memory(slug, type, scope, body, confidence, source_quote, reasoning, ...) -> Result<()>`
  - 校验 body 大小 ≤ `MAX_BODY_BYTES` (8192)
  - 校验 scope 内非 daily 记忆条数 < `MAX_SCOPE_ENTRIES` (500)
  - 写 `.md` 文件（body 为唯一真相源）
  - 更新 `memory_meta` + FTS 索引
  - 全程在一个 SQLite 事务内（文件写入成功后才更新索引；如索引写入失败，回滚索引但保留 .md 文件——因为内容是真相源）
- [ ] `read_memory(slug) -> Result<MemoryEntry>`
  - 从 `memory_meta` 查元数据
  - 从 `.md` 文件读正文
  - 合并返回
- [ ] `list_memories(scope, type_filter, ...) -> Vec<MemoryMeta>`
  - 从 `memory_meta` 全量拉取到内存 → filter + sort + paginate（对标 LiveAgent `store.rs` list 行为）
- [ ] `search_memories(query, scope, type_filter, ...) -> Vec<SearchResult>`
  - FTS5 BM25 搜索 `memory_fts`（英文/精确匹配优先）
  - FTS5 trigram 搜索 `memory_fts_tri`（中文模糊匹配）
  - 合并去重 → 按 slug 读 .md 正文
  - 支持 `include_history` 参数（如 design 所述，history snippets 是不可信的过去记录）
- [ ] `delete_memory(slug) -> Result<()>`
  - `.md` 文件移入 `.trash/`（软删除，不物理删除）
  - 从 `memory_meta` + FTS 删除索引行
- [ ] `update_memory(slug, mode, ...) -> Result<()>`
  - `mode = replace`：完全覆盖 body + meta
  - `mode = merge`：保留未变更字段，只更新指定字段
  - `mode = append`：仅 daily slug 用，追加内容到当天文件
- [ ] 验证：写→读→搜→删→恢复 全循环测试

#### 2.4 Quota 控制（常量与校验）

参考 LiveAgent `src-tauri/src/services/memory/mod.rs` 的常量：

- [ ] 定义常量：`MAX_BODY_BYTES = 8192`、`MAX_DAILY_BODY_BYTES = 32768`、`DAILY_NEAR_LIMIT_BYTES = 28672`、`MAX_SCOPE_ENTRIES = 500`、`DEFAULT_DAILY_RETENTION_DAYS = 90`、`RECENT_DAYS_LIMIT = 3`
- [ ] 在 `write_memory` 中强制执行 quota 检查
- [ ] 超限返回结构化错误（`quota_exceeded`），前端可据此提示
- [ ] 验证：写 501 条 → 第 501 条返回 quota_exceeded；写 8KB+1 body → 返回 body_too_large

#### 2.5 Reconcile 自愈机制

参考 LiveAgent `src-tauri/src/services/memory/store.rs` 的 `reconcile()` 行为：

- [ ] 实现 `reconcile() -> Result<ReconcileReport>`
  - 全量扫描 `~/.nonacode/memory/` 下的所有 `.md` 文件
  - 从 `.md` 文件的 frontmatter / 正文头部解析 slug/type/scope/description/confidence 等元数据
  - 与 `memory_meta` 表比对：
    - `.md` 文件存在但索引缺失 → 重建索引行
    - 索引行存在但 `.md` 文件缺失 → 标记为 orphan index（不自动删除，报告给用户）
    - 内容 hash 不匹配 → 以 `.md` 文件为准（重建索引）
  - 重建 FTS 索引（`DELETE FROM memory_fts` + 全量重插）
- [ ] 在 `AppDatabase` 初始化时自动调用 `reconcile()`
- [ ] 验证：手动删除 `memory-index.sqlite3` → 重启 app → reconcile 重建全部索引

#### 2.6 Daily 记忆归档

- [ ] 实现 `archive_old_daily() -> Result<()>`
  - 扫描 `daily/` 目录，将超过 `DEFAULT_DAILY_RETENTION_DAYS` 天的文件移入 `daily/.archive/<年份>/`
  - reconcile 时跳过 `.archive/` 下的文件
- [ ] 验证：创建 91 天前的 daily 文件 → 运行归档 → 文件移入 `.archive/`

#### 🔒 Review Gate R2

| 检查项 | 命令/方法 |
|---|---|
| Memory 写入后 .md 文件存在 | 检查 `~/.nonacode/memory/` 下对应路径 |
| Memory 索引可查 | `list_memories(scope=project)` 返回写入的条目 |
| FTS 搜索可用 | `search_memories("测试关键词")` 返回匹配结果 |
| Quota 硬上限生效 | 写 501 条 → quota_exceeded |
| Reconcile 自愈 | 删除 index → 重启 → 全部恢复 |
| 软删除到 .trash | delete 后检查 `.trash/` 目录 |
| supersedes 链可查 | 写新记忆指定 supersedes=旧slug → 查旧记忆标记为 superseded |
| 正文-索引分离 | 删除 index 后 .md 文件仍存在；rebuild 后内容一致 |

**Rollback**：删除 `~/.nonacode/memory/`，修复代码，重新写入测试数据

---

### Phase 3: Pipeline Ledger 实现

> 设计依据：`tiered-memory-architecture/design.md` §5。这是本任务唯一的新建组件（其余是复用已验证设计模式的从零实现）。

#### 3.1 Pipeline Ledger Schema（chat-history.sqlite3）

- [x] `010_pipeline_ledger.sql`：流水线主表
  - `pipeline_id` (TEXT PK) — 流水线稳定 id（派发时生成）
  - `cwd` (TEXT NOT NULL) — workspace 路径
  - `task_summary` (TEXT NOT NULL) — 任务简述
  - `pipeline_status` (TEXT NOT NULL) — created/dispatched/running/completed/failed/cancelled
  - `stages_snapshot_json` (TEXT) — 创建时的阶段配置快照（JSON）
  - `created_at` (TIMESTAMP) / `finished_at` (TIMESTAMP, nullable)
- [x] `011_pipeline_ledger_entry.sql`：阶段事件表
  - `id` (INTEGER AUTOINCREMENT PK)
  - `pipeline_id` (TEXT NOT NULL) — FK to pipeline_ledger
  - `stage_id` (TEXT NOT NULL) — 阶段标识（如 "design", "coding"）
  - `subagent_run_id` (TEXT) — 指向 subagentRun 表的指针（不声明 FK，与子代理表一致）
  - `provider_id` (TEXT) / `model` (TEXT)
  - `started_at` (TIMESTAMP) / `ended_at` (TIMESTAMP, nullable)
  - `outcome` (TEXT) — running/completed/failed/rejected
  - `summary` (TEXT) — 阶段产出摘要
  - `retry_count` (INT DEFAULT 0) — 重试计数

#### 3.2 Pipeline Ledger CRUD（services/ledger/store.rs）

- [x] `create_pipeline(cwd, task_summary, stages_config_json) -> pipeline_id`
  - 生成 UUID v4 作为 pipeline_id
  - 插入 pipeline_ledger 行（status = created）
- [x] `start_pipeline(pipeline_id)`
  - 更新 status = dispatched
- [x] `append_stage_entry(pipeline_id, stage_id, subagent_run_id, provider_id, model) -> entry_id`
  - 插入 pipeline_ledger_entry 行（outcome = running）
- [x] `finish_stage_entry(entry_id, outcome, summary)`
  - 更新 outcome + ended_at + summary
- [x] `finish_pipeline(pipeline_id, final_status)`
  - 更新 pipeline_status + finished_at
- [x] `increment_retry(pipeline_id, stage_id) -> new_retry_count`
- [x] `query_active_pipelines(cwd?) -> Vec<PipelineSummary>`
  - `WHERE pipeline_status IN ('created', 'dispatched', 'running')`
  - 可选 `cwd` 精确过滤当前 workspace；不传时保留全局 active 视图
  - 每条附带最后一条 entry 的 stage_id + model
- [x] `query_pipeline_detail(pipeline_id) -> PipelineDetail`
  - pipeline 主表行 + 所有 entry 按 started_at 排序
- [x] 验证：create → start → append_stage → finish_stage → finish_pipeline → query 全循环

#### 3.3 Tauri IPC 命令暴露（commands/ledger.rs）

- [x] `#[tauri::command] fn create_pipeline(...)` → 前端可调
- [x] `#[tauri::command] fn query_active_pipelines(cwd?)` → 供当前 workspace 状态卡片用
- [x] `#[tauri::command] fn query_pipeline_detail(id)` → 供详情视图用
- [x] `#[tauri::command] fn finish_stage_entry(...)` → 编排器调用
- [x] 在 `lib.rs` 的 `invoke_handler!` 中注册以上命令
- [x] 验证：从前端 `@tauri-apps/api` 的 `invoke()` 调用 `create_pipeline` → 返回 pipeline_id（前端发送框按选中 workspace 创建流水线，右侧栏通过带 `cwd` 的 `query_active_pipelines` 隔离展示）

#### 🔒 Review Gate R3

| 检查项 | 命令/方法 |
|---|---|
| Pipeline Ledger 表存在 | `sqlite3 <db> ".tables"` 包含 pipeline_ledger + pipeline_ledger_entry |
| Create + append + finish 循环通过 | 集成测试：创建 → 追加 3 个阶段 → 完成 → query 返回完整链 |
| 活跃流水线查询正确 | 创建 2 条流水线（1 completed, 1 running）→ query_active 只返回 running |
| 前端可调用 | `invoke('create_pipeline', {...})` 返回有效 pipeline_id |
| subagent_run_id 为纯指针 | 不声明 FK；subagentRun 行删除后 ledger entry 不级联删除（预期行为） |

**Rollback**：`DROP TABLE pipeline_ledger_entry; DROP TABLE pipeline_ledger;`，修复代码，重跑迁移

---

### Phase 4: Spec 更新 + 收尾

#### 4.1 更新 spec 文件

- [x] 更新 `.trellis/spec/backend/index.md`：
  - 记录 `src-tauri/` 下已创建的模块和文件路径
  - 记录 SQLite schema（两张库文件 + 各表清单）
  - 记录 Memory store 的接口列表
  - 记录 Pipeline Ledger 的接口列表
  - 更新 Quality Check 节（编译命令、测试命令）
- [x] 更新 `.trellis/spec/frontend/index.md`：
  - 记录 `src/` 下已创建的目录结构
  - 记录 TailwindCSS / @tanstack/react-virtual 配置
  - 记录 Tauri IPC 命令列表（前端可调用的 invoke 接口）

#### 4.2 集成验证

- [x] `cd src-tauri && cargo test` — 全部单元测试通过
- [x] `cd src-tauri && cargo clippy` — 无 warning
- [x] `pnpm build` — 前端构建通过
- [x] `pnpm tsc --noEmit` — TypeScript 类型检查通过
- [ ] 从零启动验证：删除 `~/.nonacode/` → 启动 app → 目录自动创建 → 迁移自动执行 → 无 panic

#### 4.3 清理与文档

- [ ] 确认无 `unwrap()` / `expect()` 残留在生产代码中（测试代码除外）
- [x] 确认所有 Tauri command 有错误处理（不 panic 到前端）
- [x] 确认 `.gitignore` 正确（不提交 `*.sqlite3`、`target/`、`node_modules/`）

---

## 3. 验证结论记录区

> Phase 1.5 抽取管线 prompt 覆盖范围验证结论（implement 阶段填写）

```
[待 Phase 1.5 执行后填写]
```

## 4. 跨任务接口契约（下游 task 依赖的本 task 产出物）

| 接口/产出 | 消费方 task | 契约描述 |
|---|---|---|
| `chatHistory` + `chatHistorySegment` schema | workspace-single-thread-search | 表结构已就绪，该 task 实现"合并迁移"（7-step 事务：segment 重编号 → FK 更新 → FTS 重建） |
| `chatHistoryMessageFts.role` 列 | workspace-single-thread-search | `WHERE role = 'user'` 可直接复用，零 schema 改动 |
| Memory store CRUD（write/read/search/delete） | staged-multi-model-workflow | 编排器在阶段完成时调用 `write_memory` 写入结构化产物 |
| Pipeline Ledger CRUD | staged-multi-model-workflow | 编排器在阶段切换时确定性写入 |
| `subagentRun` 表追溯字段 | staged-multi-model-workflow | Pipeline Ledger 的 `subagent_run_id` 指向此表 |
| Memory store 的 daily 归档 + quota | 所有 task | 统一的容量控制 |
| `~/.nonacode/` 目录结构 | 所有 task | 统一的数据库/文件路径规范 |

## 5. 实施顺序总结

```
Phase 0 (骨架)
  └→ Phase 1 (SQLite + Record Schema + 抽取管线验证)
       └→ Phase 2 (Memory Store)
            └→ Phase 3 (Pipeline Ledger)
                 └→ Phase 4 (Spec + 收尾)
```

Phase 2 和 Phase 3 之间无强依赖，但建议按此顺序推进（Memory 是 Pipeline Ledger 写入阶段产物的目标存储）。

## 6. 风险与注意

| 风险 | 缓解 |
|---|---|
| rusqlite bundled 的 SQLite 版本不支持 trigram tokenizer | Phase 1.3 验证 FTS5 trigram 可用性；如不可用，回退到 unicode61 + 手动 trigram 切分（Rust 侧预处理） |
| Tauri 2 的 State 管理与 SQLite 连接生命周期 | Phase 1.1 需确认 Tauri 2 的 `manage()` + `State<>` 模式能正确持有 SQLite 连接 |
| 大量迁移 SQL 维护成本 | 迁移文件按域分组 + 编号命名；每个迁移只做一件事 |
| Memory .md 文件的 frontmatter 格式 | Phase 2.3 需确定 .md 文件的元数据存储格式（YAML frontmatter vs JSON 头部）；建议 YAML frontmatter（对标 LiveAgent 的 Markdown 格式） |
