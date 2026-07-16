# Design：单工作空间会话与用户消息搜索

Task: `07-16-workspace-single-thread-search`

> **Ground Rules 提醒**：以下所有对 LiveAgent 源码的引用仅描述"路径 + 行为"，不含源代码片段。本任务的迁移脚本、搜索查询均需独立编写，禁止复制源码。

## 1. 结论先行

本任务交付三块东西：

| 交付物 | 复杂度 | 关键决策 |
|---|---|---|
| **数据合并迁移（方案 A）** | 高，一次性不可逆操作 | 7 步原子迁移流程 + checkpoint 边界保守处理 + dry-run/备份兜底 |
| **用户消息搜索（R2）** | 低 | 零 schema 改动，`WHERE role = 'user'` + 复用 lazy refresh |
| **UI 调整（R3）** | 低 | 移除新建对话入口 + 新增搜索面板入口 |

技术依据全部来自 `tiered-memory-architecture/design.md` 第 2 节的字段级核实结论，本设计不再重复验证 schema，只做设计决策。

## 2. 数据合并迁移设计（方案 A：R1）

### 2.1 迁移触发时机

- **首次打开 workspace 时检测**：如果同一 `WorkspaceProject.path`（cwd）下存在 ≥ 2 条 `chatHistory` 记录，触发迁移流程。
- **不自动执行**：检测到多会话后，进入 dry-run 预览 → 用户确认 → 执行的交互流程。
- **迁移完成后不重复触发**：合并后该 cwd 下只剩 1 条 conversation，自然不再触发。

### 2.2 目标 conversation 选择规则

| 规则 | 说明 |
|---|---|
| 主规则 | 选择同一 cwd 下 `updated_at` 最新的一条 conversation 作为目标（合并 sink） |
| 备选 | 如果最新 conversation 几乎为空（如 total_message_count ≤ 2），改为选择 `total_message_count` 最多的一条 |
| 用户覆盖 | dry-run 预览阶段允许用户手动指定哪条作为目标 conversation |

### 2.3 迁移前：扫描、备份、dry-run

#### 2.3.1 扫描阶段

扫描同一 cwd 下的所有 conversation，收集以下信息供 dry-run 展示：

| 收集项 | 来源 | 用途 |
|---|---|---|
| 所有候选 conversation 列表 | `chatHistory WHERE cwd = ?` | 确定合并范围 |
| 每条 conversation 的 segment 数和消息数 | `chatHistorySegment` 按 conversation_id 分组 COUNT | 展示合并后规模 |
| 每条 conversation 的 subagent 关联数 | `subagentRun WHERE parent_conversation_id = ?` COUNT | 展示引用迁移影响面 |
| 每条 conversation 的分享状态 | `chatHistoryShare WHERE conversation_id = ?` | 展示分享 token 处理计划 |
| 边缘场景标记 | 内容相似度人工判断 | 如果同一 cwd 下某些 conversation 内容差异明显（标题、时间跨度大），标记为"疑似不相关"，提示用户确认是否排除 |

#### 2.3.2 备份阶段

在 dry-run 展示之前（或在用户确认之后、执行之前）创建完整备份：

| 备份内容 | 方式 | 说明 |
|---|---|---|
| `chatHistory` 表相关行 | 导出为 JSON 快照（含所有候选 conversation 的完整行） | 可回滚的完整记录 |
| `chatHistorySegment` 表相关行 | 同上 | 含 messages_json 原文 |
| `chatHistoryShare` 相关行 | 同上 | 分享 token |
| `subagentIdentity`/`subagentRun`/`subagentRunSegment`/`subagentMessage` | 同上（按 parent_conversation_id 过滤） | 子代理关联数据 |
| `chatHistoryFtsSegmentIndex` 相关行 | 同上 | FTS 索引元数据 |

**备份格式**：JSON 文件写入 `~/.<app_name>/migrations/backup-<timestamp>-<cwd_hash>.json`，人类可读，不依赖数据库结构。这遵循 parent PRD "正文是唯一真相源" 原则——备份本身就是完整的数据快照。

#### 2.3.3 dry-run 预览

dry-run 模式执行完整的迁移计算（segment 重编号、引用重写、FTS 重建），但**写入一个临时影子副本**而非实际数据库，然后展示：

| 展示项 | 示例 |
|---|---|
| 将被合并的 conversation 列表 | "3 条对话，共 47 个 segment，2,134 条消息" |
| 合并后的目标 conversation 预览 | "合并后：48 个 segment，2,156 条消息" |
| segment 编号映射表 | source_conv_A / segment_0 → target / segment_12 |
| subagent 引用迁移计数 | "12 条子代理运行记录将重写 parent_conversation_id" |
| 分享 token 处理 | "conv_A 的分享 token 将迁移到目标" / "conv_B 无分享" |
| 被删除的 conversation | "conv_A、conv_B 将在迁移完成后删除" |

用户确认后才进入实际执行。

### 2.4 迁移执行：7 步原子流程

**原子性保证**：整个迁移在一个数据库事务内完成（或等价的 all-or-nothing 机制），任何步骤失败则整体回滚。

以下按严格执行顺序排列。变量约定：`TARGET` = 目标 conversation_id，`SOURCE_n` = 第 n 个源 conversation_id，`OFFSET_n` = 源 n 的 segment 编号偏移量。

#### Step 1：计算编号偏移量

- 目标 conversation 当前 `total_segment_count` 记为 `BASE_OFFSET`。
- 源 conversations 按 `created_at` 升序排列（最旧的先合并）。
- 第一个源的偏移量 = `BASE_OFFSET`；第二个源的偏移量 = `BASE_OFFSET + 源1的segment数`；依此递推。
- 同时计算消息编号偏移：`total_message_count` 也按同样逻辑累加。

#### Step 2：迁移 segment 数据

- 对每个源 conversation 的每个 segment：
  - `conversation_id` 改写为 `TARGET`
  - `segment_index` 改写为 `原 segment_index + OFFSET_n`
  - `segment_id`（UUID，天然全局唯一）保持不变，因此 `UNIQUE(conversation_id, segment_id)` 不会冲突
  - `messages_json`（正文）**原样保留**，不修改
  - `summary_json` 处理见 Step 2b

#### Step 2b：Checkpoint / summary_json 边界处理（关键决策）

**问题**：每个 segment 的 `summary_json` 是"前序上下文压缩结果"，在原 conversation 内部有效。合并后，源 conversation 的 segment 被追加到目标尾部，其 summary_json 的语义前提（"前面是同一个 conversation 的连续对话"）不再成立。

**策略：保守处理——保留正文，失效化跨边界 summary**

| segment 来源 | summary_json 处理 | 理由 |
|---|---|---|
| 目标 conversation 原有的 segment | **不动** | 其 summary_json 在目标内部依然有效 |
| 源 conversation 的**第一个 segment**（segment_index=0） | **清空为 null** | 它原本就是该 conversation 的起点，合并后它前面是新追加的目标内容，旧 summary 无意义 |
| 源 conversation 的**后续 segment**（segment_index>0） | **保留不动** | 其 summary_json 记录的是该源 conversation 内部前序 segment 的压缩——这部分语义在合并后依然成立（因为同一源的 segment 被连续追加，内部相对顺序不变） |

**效果**：合并后的 conversation 变为"目标完整历史 + 各源完整历史"的拼接，消息原文零丢失。合点处的 summary 缺口会在后续正常对话触发自然压缩时自动补上——不需要迁移时主动重算压缩。

**File Ledger 的处理**：`summary_json.fileLedger` 是 summary_json 的子字段，跟随 summary_json 一起清空或保留，不做单独处理。

#### Step 3：更新目标 conversation 元数据

| 字段 | 更新方式 |
|---|---|
| `total_segment_count` | `BASE_OFFSET + 所有源 segment 数之和` |
| `total_message_count` | `目标原值 + 所有源 message 数之和` |
| `active_segment_index` | 指向最后一个 segment（目标原有 + 所有源追加后的最大 segment_index） |
| `updated_at` | 当前时间戳 |
| `context_meta_json` | 需要重新计算或重置——因为 active segment 的上下文窗口范围已变。保守做法：重置为"从最新 segment 开始重新构建上下文"，让下一轮对话的自然压缩流程接管 |

#### Step 4：重写子代理表引用

这是**最容易遗漏的步骤**（已由 `tiered-memory-architecture/design.md` 第 2.2 节确认：这三张表没有 FK 约束，不处理就是静默孤儿数据）。

| 表 | 操作 | 条件 |
|---|---|---|
| `subagentIdentity` | `parent_conversation_id` 从 `SOURCE_n` 改写为 `TARGET` | `WHERE parent_conversation_id = SOURCE_n` |
| `subagentRun` | 同上 | 同上 |
| `subagentRunSegment` | 通过 `subagentRun` 关联间接定位，或如有直接 `parent_conversation_id` 字段则同样改写 | 按实际 schema 核实 |
| `subagentMessage` | 同上 | 同上 |

#### Step 5：迁移分享记录

`chatHistoryShare` 有 `ON DELETE CASCADE`，删除源 conversation 会自动删除其分享记录。处理顺序：

| 源 conversation 分享状态 | 处理方式 |
|---|---|
| 无分享记录 | 无需处理 |
| 有分享记录 | 在删除源 conversation **之前**，将 `chatHistoryShare` 行的 `conversation_id` 从 `SOURCE_n` 改写为 `TARGET`。如果目标已有分享记录，则**禁用**源的分享（保留备份记录但不迁移 token），由用户手动决定是否为目标重新生成分享 |

#### Step 6：删除源 conversation

- 删除 `chatHistory` 表中所有已迁移的源 conversation 行。
- 由于 `chatHistorySegment` 和 `chatHistoryShare` 都有 `ON DELETE CASCADE`（已验证），此时已迁移走的 segment 行不会受影响（它们的 `conversation_id` 已改为 TARGET），仍在源名下的残留行会被级联清除。
- **前提**：Step 2（segment 迁移）和 Step 4-5（引用重写）必须在此步之前全部完成。

#### Step 7：重建 FTS 索引

合并完成后，受影响 segment 的 FTS 索引需要重建：

| FTS 表 | 操作 |
|---|---|
| `chatHistoryMessageFts` | 删除所有 `conversation_id IN (TARGET)` 的旧行 + 所有 `conversation_id IN (SOURCE_n)` 的残留行；对新 `conversation_id = TARGET` 的全部 segment 执行索引回填 |
| `chatHistorySegmentFts` | 同上 |
| `chatHistoryFtsSegmentIndex` | 删除上述范围的旧元数据行，随 FTS 回填重新写入 |

**注意**：FTS 重建不必一次性全量完成——可以依赖现有的 **lazy refresh 机制**（见第 3.2 节），只标记受影响 segment 为 stale，后续搜索时按 batch 逐步刷新。但首次搜索体验会稍慢（需要先刷新 8 个 stale segment）。**建议在迁移完成后主动触发一次全量 FTS 刷新**，避免用户首搜时的延迟感知。

### 2.5 迁移后验证与审计

#### 2.5.1 自动验证

迁移完成后立即执行以下校验：

| 校验项 | 方法 | 通过标准 |
|---|---|---|
| segment 完整性 | `COUNT(*) FROM chatHistorySegment WHERE conversation_id = TARGET` | 等于 dry-run 预览数 |
| 消息总数 | `total_message_count` 字段 vs 实际 segment 内消息求和 | 一致 |
| 无孤儿子代理 | `SELECT COUNT(*) FROM subagentRun WHERE parent_conversation_id NOT IN (SELECT id FROM chatHistory)` | 等于 0 |
| 无残留源 conversation | `SELECT COUNT(*) FROM chatHistory WHERE cwd = ? AND id != TARGET` | 等于 0 |
| FTS 可搜索 | 对 TARGET 执行一次测试搜索 | 返回非空结果 |

#### 2.5.2 审计日志

迁移操作的完整审计信息写入一个迁移记录文件：

| 记录字段 | 内容 |
|---|---|
| `timestamp` | 迁移执行时间 |
| `cwd` | 目标 workspace 路径 |
| `target_conversation_id` | 合并目标 |
| `source_conversation_ids` | 被合并的源列表 |
| `segment_mapping` | 完整的 segment 编号映射表 |
| `subagent_count_migrated` | 迁移的子代理引用数 |
| `backup_path` | 备份文件路径 |
| `verification_result` | 2.5.1 的校验结果 |

审计记录写入 `~/.<app_name>/migrations/audit-<timestamp>-<cwd_hash>.json`。

### 2.6 回滚策略

如果迁移后发现问题，回滚方式：

1. **从备份恢复**：读取 `backup-<timestamp>-<cwd_hash>.json`，按逆序重建原始 conversation/segment/subagent/share 记录。
2. **删除合并后的 TARGET conversation**（此时它包含了合并的数据，回滚需要删掉它再重建原始状态）。
3. 回滚操作同样需要 dry-run 预览 + 用户确认。

**注意**：如果迁移后用户已经在合并后的 conversation 中产生了新的对话，回滚会丢失这些新对话。审计记录中需要标注"迁移后新产生的消息将无法恢复"。

## 3. 用户消息搜索设计（R2）

### 3.1 搜索索引：零 schema 改动

**已确认**（`tiered-memory-architecture/design.md` 第 2.1 节）：`chatHistoryMessageFts` 这张 FTS5 表已经包含 `role` 列（`UNINDEXED` 属性，存储但不参与全文匹配，可直接用于 `WHERE` 过滤）。

"仅搜索用户消息"只需要在现有 FTS 查询上追加 `WHERE role = 'user'` 条件，**不需要扩展表结构、新建索引或修改分词器**。

### 3.2 Lazy Refresh 复用

LiveAgent 现有的 FTS 刷新机制已验证（来源：`chat_history/db.rs` + `chat_history/mod.rs`）：

| 机制 | 行为 | 常量 |
|---|---|---|
| Stale 检测 | `chatHistoryFtsSegmentIndex` 表记录每个 segment 最后一次索引时的 `segment_updated_at` 和 `conversation_updated_at`。搜索前比对当前值，不一致则标记为 stale | — |
| Batch 刷新 | 搜索前最多刷新 `CHAT_HISTORY_FTS_REFRESH_BATCH_SIZE` 条 stale segment，避免全量回填阻塞 | **8**（每批 8 条 segment） |
| 刷新顺序 | 按 `conversation.updated_at DESC, segment_index ASC` 优先刷新最新会话 | — |

**设计决策**：直接复用此机制，不需要修改。合并迁移后首次搜索可能触发批量刷新（因为迁移改写了 segment_index），这是可接受的——迁移完成后主动触发一次全量刷新可以避免此延迟（见第 2.4 节 Step 7）。

### 3.3 搜索交互流程

```
用户输入关键词
    ↓
[后端] 触发 lazy refresh（最多刷新 8 条 stale segment）
    ↓
[后端] FTS5 查询：WHERE role = 'user' AND body MATCH '<keyword>'
    ↓
[后端] 返回结果列表（每条含：conversation_id, segment_index, message_index, message_id, role, 时间戳, 匹配片段）
    ↓
[前端] 渲染搜索结果面板：消息片段 + 时间戳 + 高亮关键词
    ↓
用户点击某条结果
    ↓
[前端] 加载对应 segment（如未加载）→ 滚动到 message_id 位置 → 高亮
```

### 3.4 搜索结果字段（已从 search.rs 核实）

FTS 搜索返回的每条命中包含以下字段，足以支撑跳转定位：

| 字段 | 用途 |
|---|---|
| `conversation_id` | 合并后为单一 TARGET，确保搜索范围限定在本 workspace |
| `segment_index` | 定位消息在哪个 segment |
| `message_index` | 消息在 segment 内的序号 |
| `message_id` | 消息稳定 ID（用于精确 DOM 定位） |
| `role` | 始终为 `'user'`（因 WHERE 条件已过滤） |
| `body` | 匹配的消息正文片段（用于预览） |
| 时间戳 | 结果排序与展示 |

### 3.5 跳转定位机制

点击搜索结果后的跳转流程（与第 5 节懒加载机制配合）：

1. **检查 segment 是否已加载**：合并后的持久对话可能有几十个 segment，前端维护当前已加载的 segment 范围（`loadedSegmentRange`，见第 5 节）。
2. **如果目标 segment 未加载**：先按 §5.3 的流程批量加载从当前已加载顶部到目标 segment 之间的所有 segment（避免跳转后中间出现空洞），再定位。
3. **如果目标 segment 已加载**：直接进入下一步。
4. **滚动定位**：通过虚拟列表的 `scrollToIndex`（或等价 API）定位到目标行，再使用 `message_id` 精确匹配 DOM 元素。
5. **高亮**：临时高亮目标消息（如背景色闪烁 2 秒），同时高亮搜索关键词。

### 3.6 搜索范围限定

| 限定维度 | 方式 |
|---|---|
| workspace 限定 | 搜索查询追加 `WHERE conversation_id = <TARGET>`，确保只搜本 workspace 的持久对话 |
| role 限定 | `WHERE role = 'user'` |
| 不搜索 assistant | 同上，role 条件天然排除 |

## 4. UI 调整（R3）

### 4.1 移除"新建对话"入口

| 改动点 | 说明 |
|---|---|
| 移除触发路径 | `activateWorkspaceProject({ startConversation: true })` 这条路径不再暴露给用户 |
| UI 表现 | workspace 打开后直接加载唯一的持久对话（TARGET conversation），没有"新建对话"按钮/菜单 |
| 边缘情况 | 如果 workspace 首次打开（没有任何 conversation），则创建第一条，此后不再新建 |

### 4.2 新增搜索入口

| 位置 | 交互 |
|---|---|
| 对话顶部工具栏 | 搜索图标按钮，点击展开搜索输入框 |
| 快捷键 | 建议绑定 `Ctrl+Shift+F`（或等价组合），快速唤出搜索 |
| 搜索面板 | 从顶部或侧边滑出，展示结果列表；点击结果跳转后面板可自动收起 |

### 4.3 迁移引导 UI

首次检测到多 conversation 时的引导流程：

```
Workspace 打开
    ↓
检测到 cwd 下有 ≥ 2 条 conversation？
    ↓ Yes
弹出迁移引导面板：
  "检测到本工作空间下有 N 条历史对话，建议合并为一条持久对话。
   [查看详情] [稍后] [不合并]"
    ↓ 用户点击"查看详情"
展示 dry-run 预览（第 2.3.3 节内容）
  [确认合并] [取消]
```

## 5. 会话记录流式懒加载（合并后长对话的性能保障）

### 5.1 问题背景：合并后对话可能极长

合并迁移（§2）将同一 workspace 的所有历史 conversation 合为一条。合并后的持久对话可能有几十个 segment、数千条消息。如果打开 workspace 时全量加载所有 segment 的 `messages_json` 到内存，会有两个问题：

| 问题 | 影响 |
|---|---|
| 内存占用 | 数千条消息 × 每条几 KB = 几十 MB 级别的 JSON 在内存中 |
| 首屏延迟 | 反序列化全部 segment 的 messages_json 需要可观时间，用户打开 workspace 后等待感明显 |

### 5.2 已有基础：DOM 虚拟化（已验证，直接复用）

经核实 `pages/chat/transcript/TranscriptList.tsx`，LiveAgent 的聊天记录列表**已经使用 `@tanstack/react-virtual` 做了 DOM 级虚拟化**：

| 机制 | 实现位置（行为描述，非代码引用） | 复用方式 |
|---|---|---|
| 虚拟列表核心 | `TranscriptList` 内部 `useVirtualizer`，只渲染可视区 + overscan=5 行 | 直接保留，无需新建 |
| 动态高度估算 | `rowModel.ts` 的 `estimate` 字段 + `measureElement` 实测修正 | 直接保留 |
| 稳定行 key | `getItemKey` 返回行稳定 key，滚动时不触发 React 重渲染 | 直接保留 |
| 流式行保护 | `rangeExtractor: extractLiveRange`，正在输出的行强制挂载 | 直接保留 |
| 自动跟随 | `useScrollFollow`，新消息到达自动滚到底 | 直接保留 |

**结论**：DOM 层面的性能已由虚拟列表保障——即使 10000 条消息在内存中，DOM 节点也始终只有 ~15-20 个。**我们需要补的是数据层的懒加载**——不是所有 segment 的 `messages_json` 都需要一开始就在内存中。

### 5.3 设计：Segment 级懒加载（新增）

#### 5.3.1 两层模型

```
Layer 1 (DOM)：虚拟列表只渲染可见行          ← 已有，复用 @tanstack/react-virtual
Layer 2 (Data)：只加载已加载范围附近的 segment ← 新增，本节设计
```

#### 5.3.2 加载状态模型

前端维护以下状态：

| 状态字段 | 类型 | 说明 |
|---|---|---|
| `loadedSegmentMin` | `number` | 当前已加载的最小 segment_index（最新的 segment 编号最大，最早的编号最小） |
| `loadedSegmentMax` | `number` | 当前已加载的最大 segment_index |
| `totalSegmentCount` | `number` | 合并后 conversation 的 segment 总数（从 `chatHistory.total_segment_count` 读取） |
| `isLoadingMore` | `boolean` | 是否正在加载更早的 segment |
| `hasMore` | `boolean` | `loadedSegmentMin > 0` 时为 true，表示还有更早的 segment 未加载 |

#### 5.3.3 初始加载（Tail Window）

| 参数 | 值 | 说明 |
|---|---|---|
| 初始加载量 | 最新 2-3 个 segment | 用户打开 workspace 通常是为了继续最近的对话；最新 segment 对应当前活跃上下文 |
| 加载方式 | 按 `segment_index DESC` 取最新 N 个 segment 的 `messages_json` | 对齐现有 `history.get` 的 tail window 设计模式（WebUI 端已有 `max_messages` + `has_more` 机制可参考） |
| 初始状态 | `loadedSegmentMin = totalSegmentCount - N`，`loadedSegmentMax = totalSegmentCount - 1` | N = 初始加载的 segment 数 |
| 特殊情况 | 如果 `totalSegmentCount ≤ N`，一次性加载全部，`hasMore = false` | segment 总数不多时不需要懒加载 |

#### 5.3.4 向上滚动触发加载

| 触发条件 | 检测方式 |
|---|---|
| 滚动位置接近已加载区域的顶部 | 虚拟列表的 scroll 位置 ≤ 2 个视口高度时触发（给用户"无缝"体验，加载完成前不会看到空白） |
| 且 `hasMore = true` | 还有更早的 segment 未加载 |
| 且 `isLoadingMore = false` | 避免重复触发 |

**加载流程**：

1. 设置 `isLoadingMore = true`，在列表顶部显示骨架屏占位符
2. 后端按 `segment_index` 倒序加载更早的 1-2 个 segment 的 `messages_json`
3. 将新加载的消息 **prepend** 到 `historyItems` 数组头部
4. **保持滚动位置**：prepend 后虚拟列表的总高度增加，需要补偿 scrollTop 以避免用户看到的视口内容跳动（在 prepend 前记录 scrollHeight，prepend 后差值补偿）
5. 更新 `loadedSegmentMin`，设置 `isLoadingMore = false`
6. 如果 `loadedSegmentMin === 0`，设置 `hasMore = false`，移除骨架屏

#### 5.3.5 与压缩机制的协作

合并后的对话中，旧 segment 可能携带 `summary_json`（压缩检查点）。懒加载时遇到 summary 的处理：

| 场景 | 处理 |
|---|---|
| segment 有 `summary_json` | summary 作为 SummaryCard 行渲染（已有组件），用户可点击展开查看压缩内容 |
| 用户展开 SummaryCard | 按需加载该 summary 覆盖的原始消息（二级懒加载），或直接展示 summary 文本（不加载原始消息） |
| 合并迁移的 summary 缺口 | 按 §2.4 Step 2b 的策略，只有源 conversation 第一个 segment 的 summary 被清空——意味着大部分旧消息仍在 summary 保护下，懒加载的裸消息量可控 |

**关键结论**：压缩机制天然减少了需要懒加载的裸消息量。懒加载与压缩是互补关系，不是替代关系。

#### 5.3.6 搜索跳转时的批量加载

当用户从搜索结果跳转到一个未加载的 segment 时（§3.5），不能只加载目标 segment 一个——否则目标 segment 和已加载区域之间会出现空洞（未加载的 segment 导致行号不连续）。处理策略：

| 目标 segment 位置 | 处理 |
|---|---|
| 在已加载范围内 | 直接滚动定位 |
| 在已加载范围上方 | 批量加载从 `loadedSegmentMin` 到目标 segment_index 之间的所有 segment（一次性），prepend 后再定位 |
| 加载量过大（如跳转到最早的消息） | 分批加载并显示进度条，或提供"跳转到此位置"确认按钮让用户知晓需要加载数据 |

#### 5.3.7 性能预期

| 指标 | 估算 |
|---|---|
| 单 segment `messages_json` 大小 | 典型 10-50KB（数十条消息） |
| 初始加载（2-3 segment） | 20-150KB，毫秒级 |
| 每次懒加载（1-2 segment） | 10-100KB，用户无感 |
| DOM 节点数 | ~15-20 个（overscan=5，与消息总量无关） |
| 全部加载完的内存峰值 | ~2-5MB（500 条消息级别），可接受 |
| 虚拟列表渲染帧率 | 60fps（只有 ~20 个 DOM 节点参与布局） |

## 6. 遗留验证项（进入 implement 阶段前需确认）

1. **`context_meta_json` 的结构**：迁移时需要重置或重算此字段（第 2.4 节 Step 3），但本文档未核实其内部 schema。implement 阶段需读取相关代码确认其字段结构，以决定"重置为空让自然压缩接管"是否安全。
2. **`subagentRunSegment` 和 `subagentMessage` 的关联路径**：已确认 `subagentRun` 有 `parent_conversation_id`，但 `subagentRunSegment`/`subagentMessage` 是否直接持有 `parent_conversation_id` 还是通过 `subagentRun` 间接关联，需在 implement 阶段确认，以决定是直接改写还是通过 JOIN 批量更新。
3. **`chatHistoryFtsSegmentIndex` 的重建策略**：是删除全部 TARGET 相关行后重建，还是仅标记 stale 依赖 lazy refresh，需在 implement 阶段结合性能测试决定。当前设计建议主动全量刷新（第 2.4 节 Step 7），但具体实现取决于数据量。
4. **prepend 后的滚动位置补偿精度**：§5.3.4 的懒加载在 prepend 新 segment 时需要补偿 scrollTop 以避免视口跳动。`@tanstack/react-virtual` 的虚拟列表在动态高度场景下的 scroll 补偿精度需实测验证——如果 `estimateSize` 与实际高度偏差较大，prepend 后的视口可能偏移几像素。如果偏差可接受（< 1 屏高度的 10%），不做特殊处理；如果不可接受，需在 prepend 后做一次 `scrollToIndex` 校正。
5. **搜索跳转批量加载的阈值**：§5.3.6 中"加载量过大时分批加载"的阈值需要结合用户体验测试确定——跳转跨越多少个 segment 时需要显示进度条而不是静默加载。

## 7. 验收对照

| PRD Acceptance Criteria | 本设计的回应 |
|---|---|
| workspace 内找不到"新建对话"入口，所有历史内容在合并后的持久对话中可见，顺序正确 | 第 4.1 节移除入口；第 2.4 节 segment 按时间顺序迁移 + 连续编号，保证顺序正确；第 5 节懒加载确保超长对话也能流畅滚动查看 |
| 迁移前有 dry-run 预览与用户确认，有可回滚备份，不静默丢失 | 第 2.3.2 节备份；第 2.3.3 节 dry-run 预览；第 2.6 节回滚策略 |
| 子代理运行记录、分享、pin 状态正确关联到目标 conversation，无孤儿数据 | 第 2.4 节 Step 4（子代理表重写）、Step 5（分享迁移）；第 2.5.1 节自动验证含孤儿检测 |
| 搜索结果仅含用户消息，不含 assistant 响应 | 第 3.1 节：`WHERE role = 'user'`，零 schema 改动 |
| 点击搜索结果可跳转到对话内原始位置并高亮 | 第 3.4 节搜索结果含 `segment_index`/`message_id`；第 3.5 节跳转定位机制（含未加载 segment 的批量加载）；第 5.3.6 节搜索跳转的懒加载配合 |
| 搜索结果与实际对话内容一致 | 第 3.6 节搜索范围限定为合并后的 TARGET conversation；FTS 索引与 segment 正文同源（`tiered-memory-architecture` 第 2.3 节正文与索引分离原则） |
