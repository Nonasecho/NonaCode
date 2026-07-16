# Design：分层记忆架构（Record/结构化记忆/滚动摘要）

Task: `07-16-tiered-memory-architecture`

## 1. 结论先行

现状核实（本文档基于对 `LiveAgent-main/` 源码的直接 Read/Grep 验证，非文档转述）：LiveAgent 现有的「History（chatHistory + chatHistorySegment + 两级 FTS）+ Memory（结构化事实 + 回合级自动提取）」组合，**在 Record 层已经基本满足"不丢失、可检索"的目标**，不需要重新发明一套三层架构。本任务的实际交付是：

1. 确认并文档化 Record 层现状（不新建代码，只做验证 + 必要的最小接口暴露）。
2. 为 `workspace-single-thread-search` 的数据合并迁移提供确定性的技术依据（哪些表需要重写外键、哪些字段需要重新编号）。
3. 明确"阶段交接结构化产物"写入 Memory store 的具体字段映射。
4. 提出一个**新建**的最小组件：轻量"任务流水线账本"（Pipeline Ledger），用于 `staged-multi-model-workflow` 的可追溯性需求——这是本任务唯一需要新写代码的地方，其余均为复用/暴露接口。

> 依据 parent PRD 的 Ground Rules：以下所有对源码行为的引用仅描述"验证到的事实"，不包含、不引用任何源代码片段本体；本项目的实现代码需独立编写。

## 2. Record 层：现状核实结论（R1）

### 2.1 表结构事实（已验证字段级 schema）

- `chatHistory`：一行 = 一条 conversation，字段包含 `id`、`title`、`provider_id`、`model`（均 `NOT NULL`，确认"一个 conversation 绑一个模型"）、`session_id`、`cwd`、`context_meta_json`、`active_segment_index`、`total_segment_count`、`total_message_count`、`is_pinned`、`pinned_at`、时间戳。
- `chatHistorySegment`：主键 `(conversation_id, segment_index)`，另有 `UNIQUE(conversation_id, segment_id)`；`FOREIGN KEY(conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE`。`segment_index` 的作用域是**单个 conversation 内部**，不是全局唯一。
- `chatHistoryShare`：主键 `conversation_id`，`FOREIGN KEY(conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE`——删除一个 conversation 会自动级联删除它的分享记录。
- `chatHistoryMessageFts`（FTS5，trigram 分词）：列包含 `conversation_id`、`segment_index`、`segment_id`、`message_index`、`message_id`、**`role`**（均标记 `UNINDEXED`，即存储但不参与全文匹配，可直接用于 `WHERE` 过滤）、`title`、`cwd`、`body`（参与匹配）、各类时间戳。
- `chatHistorySegmentFts`：同样是 FTS5 trigram，聚合 segment 级文本，不含 `role`（因为它是 segment 粒度，不是单条消息粒度）。
- 子代理三张表 `subagentIdentity` / `subagentRun` / `subagentMessage`：均以 `parent_conversation_id` 作为业务外键，**但没有声明 `FOREIGN KEY ... REFERENCES chatHistory(id)`**，即数据库层面不做级联约束或级联删除。

### 2.2 对 R1 三个核实问题的结论

| 待核实问题 | 结论 |
|---|---|
| `chatHistorySegment` 是否 append-only，压缩不删旧数据？ | **确认**：正常同步路径是 `INSERT ... ON CONFLICT DO UPDATE`（upsert），真正的 `DELETE` 只发生在"编辑重发/截断"这种用户主动触发的场景（截断到目标消息之后），不是自动压缩的副作用。因此"压缩丢失原文"的风险不成立；唯一的数据缩减路径是用户显式的编辑重发操作，这是预期行为，不违反"不丢失"原则。 |
| `chatHistoryMessageFts` 是否已支持按 `role` 过滤？ | **确认支持，且零 schema 改动**：`role` 已是该 FTS 表的一列（`UNINDEXED`），`workspace-single-thread-search` 的"仅搜索用户消息"需求只需要在现有查询上追加 `WHERE role = 'user'`，不需要新建索引或表结构变更。 |
| 多 conversation 合并到一条持久线程，技术代价是什么？ | 已确认走**数据合并（方案 A）**（另一任务已定），代价清单：① `segment_index` 需在目标 conversation 内重新连续编号（避免与目标 conversation 现有 segment 撞主键）；② `chatHistoryShare` 会在源 conversation 被删除时级联清除，若要保留分享状态需在删除前把 token 迁移到目标 conversation；③ `subagentIdentity`/`subagentRun`/`subagentMessage` 三张表的 `parent_conversation_id` **必须手动批量重写**指向目标 conversation id，否则产生查无所依的孤儿记录（数据库不会替你级联，也不会报错，是静默的数据不一致）；④ FTS 两张表（`chatHistoryMessageFts`/`chatHistorySegmentFts`）需要在合并后针对新 `segment_index` 重新生成索引行（原有按旧 index 存的行需要一并重写或删除重建）。 |

以上①-④是 `workspace-single-thread-search` 迁移脚本必须逐项处理的清单，已同步写入该任务的 design 依据（本任务提供技术依据，实现仍在该任务内完成）。

### 2.3 底层存储技术核实：SQLite（单机本地文件，非 client-server 数据库）

已确认 History 表结构的底层实现是 **SQLite**（通过 `rusqlite` 这个 Rust 绑定库操作），不是 Postgres/MySQL 一类需要独立部署服务进程的数据库：

- 落盘形态是本地单文件：`chatHistory`/`chatHistorySegment`/`chatHistoryShare` 等表存于 `~/.liveagent/chat-history.sqlite3` 一个文件里；应用设置另存一个文件（`config.sqlite`），Memory 索引又是另一个独立文件（`memory-index.sqlite3`）——**职责分离，一个功能域一个 SQLite 文件，不是所有数据挤进一个大库**。
- 全文检索直接用 SQLite 自带的 **FTS5** 虚拟表机制，分词器选的是 `trigram`（按字符三元组切分，不依赖分词词典，对中文等无天然分隔符的语言友好），不需要引入外部搜索引擎（如 Elasticsearch）。

**一个更重要的架构原则，值得我们直接借鉴（设计模式而非代码）——"正文与索引分离"**：

| 数据域 | 正文（真相源） | 索引（派生、可重建） |
|---|---|---|
| Chat History | `chatHistorySegment.messages_json`（消息原文） | `chatHistoryMessageFts`/`chatHistorySegmentFts`（FTS5 虚拟表） |
| Memory | `~/.liveagent/memory/` 下的 Markdown 文件（人类可读文本是真相源） | `memory-index.sqlite3` 里的 `memory_meta`/`memory_fts`/`memory_fts_tri`（SQLite 索引，纯粹为加速检索） |

这个分层意味着：**索引损坏或丢失不等于数据丢失**——只要正文还在（JSON 字段或 Markdown 文件），索引都可以整表重扫重建。这对我们"历史内容永不物理丢失"的核心原则是一层额外保险，本项目在自选技术栈时应遵循同样的原则：

> **设计要求（新增，纳入本任务的技术约束）**：无论最终选择什么数据库/存储技术，Record 层与后续的搜索索引/召回索引必须保持"正文是唯一真相源，索引是可丢弃可重建的派生物"这一分层，不允许出现"索引是唯一存放某些字段的地方，索引丢了数据就真的没了"的设计。Pipeline Ledger（第 5 节）同样要遵循此原则：其存储的 `subagentRunId` 只是指针，不复制 `subagentRun` 表的实际内容，天然符合这个约束。

## 3. 结构化记忆层：写入位置与字段映射（R2）

**决策：阶段交接产物直接写入现有 Memory store，不新建平行存储。** 具体映射：

| 阶段产出 | Memory `scope` | Memory `type` | 说明 |
|---|---|---|---|
| 设计阶段：决策清单/架构约定 | `project` | `project` | 绑定当前 workspace 的 cwd 作为 project 域 |
| 调研阶段：技术结论 | `project` | `reference` | `source_quote` 记录调研来源片段 |
| 编码阶段：变更说明 | 不写 Memory，由 Pipeline Ledger（见第 5 节）记录，因为这是确定性事实而非需要置信度判断的"事实" | — | — |
| 审计阶段：通过/拒绝结论 | `project` | `feedback` | 拒绝时通过 `conflicts_with` 关联被否决的设计/编码阶段记忆条目 |

**关于"回合级自动提取管线是否覆盖任务进展类事实"这一开放问题**：需要实际读取抽取引擎的 prompt 内容（`extractionEngine.ts` 及 `prompts/extraction.ts`）才能给出确定结论，本次 design 阶段验证了管线**存在**且协议结构（`SubmitMemoryPlan`）明确，但未逐字核对其 prompt 覆盖范围是否天然包含"任务进展"类表述——**这是 implement 阶段动手前的最后一项必须验证的事实**，标记为本设计的唯一遗留验证项（见第 6 节）。无论结论如何，都不影响本节的写入位置决策：阶段交接产物走独立的显式写入路径（由 `staged-multi-model-workflow` 的编排层在阶段完成时主动调用 Memory 写入接口），**不依赖、也不等待回合级自动提取管线**，两者是互补关系而非替代关系。

## 3.1 记忆存储增长控制策略（源码核实）

上一节确定了"阶段交接产物写入 Memory store"，随之而来的工程问题：**记忆会不会无限膨胀导致文件过大、查询变慢？是否需要按日期拆分文件？**

本节基于对 `src-tauri/src/services/memory/` 全目录的直接 Read/Grep 核实，给出结论。

### 3.1.1 物理存储模型：一 slug 一文件，不是大文件追加

LiveAgent 的 Memory **不是**往一个文件里追加内容，而是**每条记忆一个独立 `.md` 文件**。文件布局已从 `paths.rs` 的 `path_for()` 函数验证：

| 数据域 | 目录路径 | 文件粒度 |
|---|---|---|
| global user/feedback | `~/.liveagent/memory/global/user/<slug>.md` | 一 slug 一文件 |
| global 其他类型 | `~/.liveagent/memory/global/<slug>.md` | 一 slug 一文件 |
| 项目记忆 | `~/.liveagent/memory/projects/<workdir_hash>/<slug>.md` | 一 slug 一文件 |
| **daily 日记** | `~/.liveagent/memory/global/daily/<YYYY-MM-DD>.md` | **一天一文件（已按日期拆分）** |
| daily 归档 | `~/.liveagent/memory/global/daily/.archive/<年份>/<YYYY-MM-DD>.md` | 按年份子目录归档 |
| 软删除 | `<scope_dir>/.trash/` | 删除的记忆移入回收站 |
| SQLite 索引 | `~/.liveagent/memory/memory-index.sqlite3` | 全部记忆的索引（可从 .md 重建） |

**关键结论**：「一直追加导致单文件膨胀」的担忧**不成立**——每条记忆是独立文件，新建记忆 = 创建新文件或覆盖同 slug 文件，不存在跨条目的文件增长。

### 3.1.2 各层级的容量上限（已验证常量）

从 `mod.rs` 中的常量定义核实，LiveAgent 对记忆容量设了**物理硬上限**：

| 限制维度 | 常量/机制 | 值 | 效果 |
|---|---|---|---|
| 单条 memory body | `MAX_BODY_BYTES` | 8 KB | 单条记忆正文有物理上限 |
| 单天 daily body | `MAX_DAILY_BODY_BYTES` | 32 KB | 单天日记不会无限长 |
| daily 接近上限警告 | `DAILY_NEAR_LIMIT_BYTES` | 28 KB | 超 28KB 触发"建议摘要"提示 |
| 每 scope 非 daily 记忆条数 | `MAX_SCOPE_ENTRIES` | 500 | 写超直接返回 `quota_exceeded` 错误 |
| daily 保留天数 | `DEFAULT_DAILY_RETENTION_DAYS` | 90 天 | 旧日记自动归档 |
| overview 中展示的 daily 条数 | `RECENT_DAYS_LIMIT` | 3 条 | 最近 3 天的日记才注入 system prompt |

**极端上限估算**：一个 scope 满 500 条 × 每条 8KB = 约 **4MB** 的 .md 文件总量。这对本地文件系统是微不足道的量。

### 3.1.3 查询路径：走 SQLite FTS5，不扫文件

从 `search.rs` 和 `store.rs` 的 `list()` / `search()` 实现核实：

- **搜索**：请求先查 `memory-index.sqlite3`（FTS5 BM25 + trigram 双索引），返回 slug 列表，再按 slug 读取对应 .md 文件拿正文。
- **列表**：从 SQLite 拉 `memory_meta` 全量行到 Rust 内存，再做 filter + sort + paginate。
- **结论**：查询速度取决于 SQLite 索引大小，**与磁盘上 .md 文件数量无直接关系**。500 条级别的 `memory_meta` 全量加载是微秒级操作。

### 3.1.4 增长控制：四道防线

| 防线 | 机制 | 来源文件 | 效果 |
|---|---|---|---|
| **1. Quota 硬上限** | 写入时检查 `count_non_daily_entries()` 是否 ≥ `MAX_SCOPE_ENTRIES`，超限直接拒绝 | `search.rs` → `validate_scope_quota()` | 非 daily 记忆物理封顶 500 条/scope |
| **2. Organizer 整理器** | LLM 驱动的 scan→cluster→plan→gate→apply 流水线：对 >8 条的记忆做主题聚类，按簇合并/去重/淘汰 | `organize.rs` | 语义级压缩：相似记忆 `merge_into`，过时记忆 `delete`，不是静默归档 |
| **3. supersedes/conflicts_with 链** | 新记忆可声明取代旧记忆（`supersedes` 指定被取代的 slug），或标记矛盾关系（`conflicts_with`） | `mutations/evidence.rs` | 事实更新打补丁不叠 buff，新记忆替换旧记忆时旧记忆可被淘汰 |
| **4. Daily 归档** | 过期 daily 文件移入 `.archive/<年份>/`；reconcile 时自动跳过已归档文件 | `paths.rs` → `path_for_meta()` + `maintenance.rs` | 日记文件不无限堆积 |

此外，**reconcile 自愈机制**（`store.rs` → `reconcile()`）：每次 MemoryStore 打开时全量扫描 .md 文件重建索引，索引损坏/漂移自动修复，**内容永远是唯一真相源**——这正是 2.3 节"正文与索引分离"原则的具体实现。

### 3.1.5 对本任务的设计约束

基于以上核实，对本项目记忆存储的增长控制策略确定如下设计约束：

| 决策 | 结论 | 依据 |
|---|---|---|
| daily 日记 | ✅ 采用按日期拆分（一天一文件） | 已验证 LiveAgent 天然如此；单天 32KB 上限合理 |
| 普通 memory | ❌ **不按日期拆分** | 一 slug 一文件 + quota 500 + organizer 合并已足够。按日期拆会破坏语义去重——同一主题的记忆散落在多个日期文件里，整理时需跨文件聚合，得不偿失 |
| 索引 | ✅ SQLite FTS5，与内容文件分离 | 查询走索引不扫文件；索引可从 .md 全量重建，符合"正文为唯一真相源"原则 |
| 增长控制 | ✅ 复刻四道防线：quota + organizer + supersedes + daily 归档 | 这是经过验证的成熟增长控制模型，无需另发明 |
| Pipeline Ledger 的增长 | ✅ 参考同样模型：有上限（最近 N 条）、确定性写入、可从编排层状态重建 | Pipeline Ledger 是确定性事实（非 LLM 生成），体量远小于 Memory，增长风险更低 |

## 4. 滚动摘要/检查点：不新建，复用现有压缩机制（R3 前半）

现有 summary checkpoint + File Ledger（确定性文件账本）已经承担"防止摘要丢细节"的职责，本任务不重新设计这部分。File Ledger 的确定性扫描模式（只认 `Read`/`Write`/`Edit`/`Delete`、按路径去重、超限驱逐、非 LLM 生成）被视为一个值得复刻的**设计模式**（不是代码），应用到下面第 5 节的 Pipeline Ledger 设计中。

## 5. 新建组件：任务流水线账本（Pipeline Ledger）（R3 后半，本任务唯一需要新写代码的部分）

### 5.1 为什么需要新建

现有 File Ledger 只覆盖文件级操作，不记录"哪条任务流水线、当前在哪个阶段、由哪个模型执行"这类事实；`staged-multi-model-workflow` 需要跨越多个子代理运行（一条流水线 = 设计子代理 → 编码子代理 → 审计子代理，可能是 3-4 次独立的 `SubagentRun`）的统一追溯视图，而现有 `subagentRun` 表是"以单次子代理运行为单位"记录的，天然不带"这几次运行属于同一条业务流水线"的分组概念。

### 5.2 设计约束（对齐 File Ledger 模式，但独立实现）

- **确定性、非 LLM 生成**：账本条目由编排层代码在阶段切换/子代理运行开始结束时确定性写入，不依赖模型总结。
- **按流水线 id 分组**：每条任务流水线有一个稳定 id（例如派发时生成的 `pipeline_id`），账本记录 `pipeline_id → [{stage, providerId, model, subagentRunId, startedAt, endedAt, outcome}]` 的有序列表。
- **与现有 `subagentRun` 表是引用关系，不是复制**：账本条目只存 `subagentRunId` 作为指针，实际的 model/provider/workdir 等字段仍以 `subagentRun` 表为准，避免双写不一致。
- **有上限与查询接口**：每个 workspace 的账本条目需要有合理上限（如最近 N 条已完成流水线），供 UI 的"任务流水线状态卡片"和"当前所有进行中任务"汇总视图查询。

### 5.3 存储位置（留待 implement 阶段结合具体技术栈落地，不预设技术栈）

按 parent PRD Ground Rules，本项目技术栈不预设与 LiveAgent 一致；Pipeline Ledger 可以是一张新表、一个独立文件、或者附加在编排层自己的状态存储里，具体形式取决于 `staged-multi-model-workflow` 任务最终选定的技术栈，本设计只约束**行为契约**（上面的字段与查询能力），不约束具体实现介质。

## 6. 遗留验证项（进入 implement 阶段前必须完成）

1. **抽取管线 prompt 覆盖范围**：需要逐字读取抽取引擎的 prompt 构造逻辑，确认是否需要为"任务进展类事实"新增独立的抽取触发点，还是可以完全依赖 `staged-multi-model-workflow` 编排层的显式写入（第 3 节结论已说明两者互补，即便回合级提取不覆盖也不阻塞本任务，但仍应查清楚以避免未来重复造轮子）。
2. **合并迁移脚本的具体 SQL/等价实现**：第 2.2 节①-④的清单需要在 `workspace-single-thread-search` 的 implement 阶段转化为具体的迁移步骤，本任务只提供技术依据，不代为实现。
3. **Pipeline Ledger 与 Memory store 的查询接口整合**：UI 的"当前所有进行中任务"汇总视图需要同时查 Pipeline Ledger（进行中/已完成状态）和 Memory store（阶段产出内容），两者的联合查询接口设计留给 `staged-multi-model-workflow` 的 implement 阶段。

## 7. 验收对照

| PRD Acceptance Criteria | 本设计的回应 |
|---|---|
| 产出现状核实结论，附源码路径与验证方式 | 见第 2.2 节表格，字段/行为均来自直接 Read 源码（`history_db.rs`、`chat_history/{db,fts,search,segments,types}.rs`），非文档转述。 |
| 明确阶段交接结构化产物写入位置 | 见第 3 节映射表，决策为复用 Memory store。 |
| 若抽取范围不覆盖任务进展类事实，给出扩展方案 | 见第 3 节说明：不依赖抽取管线，走编排层显式写入，天然规避此风险；抽取管线本身是否需要扩展列为遗留验证项（第 6.1 条），不阻塞主线设计。 |
| 明确是否需要新增"阶段/决策账本" | 见第 5 节，需要，即 Pipeline Ledger，设计约束已给出。 |
| 长对话场景下模型能正确回忆历史 | 由第 2 节确认的现状（segment 不丢失 + FTS 可检索 + Memory 结构化召回）组合已可支持，长对话场景的具体验证放在 implement 阶段的集成测试中做。 |
| 记忆存储增长控制策略（防止文件膨胀/查询变慢） | 见第 3.1 节：物理模型为一 slug 一文件（非追加）；daily 天然按日期拆分；查询走 SQLite FTS5 不扫文件；四道增长控制防线（quota 500 + organizer 合并 + supersedes 链 + daily 归档）均经源码核实。设计约束：普通 memory 不按日期拆分（会破坏语义去重），daily 采用日期拆分，索引与内容分离可重建。 |
