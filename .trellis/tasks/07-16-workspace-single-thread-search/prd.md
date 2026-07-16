# 单工作空间会话与用户消息搜索

## Parent

`07-16-multi-model-agent-app`（多模型协作式 Agent 应用）

## Depends On

`07-16-tiered-memory-architecture`（依赖其 Record 层作为数据源与搜索索引的落地）

## Architecture Decision：采用方案 A（数据合并）

### 方案 A vs 方案 B 优缺点对比

| | 方案 A：数据合并（迁移底层 segment 到同一 conversation） | 方案 B：视图拼接（不动数据，仅 UI 层按时间线拼接展示） |
|---|---|---|
| 长期维护成本 | 低——只有一条 `conversation_id`，FTS、分享、pin、子代理 `parentConversationId` 关联、未来新功能都天然只认一个 id，不需要到处写"其实这是好几条拼起来的"兼容逻辑。 | 高——每个新功能（分享、编辑重发、审计追溯）都要考虑"这条看起来连续的对话其实是好几个底层 conversation"，边界 case 会越滚越多。 |
| 用户体验一致性 | 真正意义上的"一个对话"，编辑重发（从某条消息 truncate 后重发）等操作语义清晰，不会有"这条消息属于底层第几个 conversation"的歧义。 | 编辑重发、分享等功能在拼接视图下语义容易含糊（truncate 的是哪个底层 conversation 的 segment？分享的是哪一条底层记录？）。 |
| 实施成本/风险 | 需要写迁移脚本：合并 segment、重新编号 `segment_index`、重新计算压缩 checkpoint 边界（不能直接拼接两个 conversation 各自独立的压缩历史）、同步更新所有以 `conversationId` 为外键的表（如子代理 `SubagentRunSummary.parentConversationId`、`chatHistoryShare`、pin 状态、FTS 索引）。一次性、有一定不可逆风险，必须配迁移前自动备份 + dry-run 校验。 | 零迁移风险，改动完全在查询/展示层，出错可随时回退。开发周期短。 |
| 适用场景边界 | 如果同一 cwd 历史上被多个互不相关的项目共用过（理论边缘场景），强制合并可能不是用户预期，需要迁移前有确认/预览步骤。 | 天然规避这个边缘场景，因为底层数据不动。 |

**结论（按用户要求采用）：方案 A**。长期干净、体验一致的收益，大于一次性迁移的实施成本，只要把风险点在 design/implement 阶段管住即可。

### 方案 A 的风险清单（已由 `tiered-memory-architecture` 的 design.md 核实字段级事实，implement 阶段按此清单逐项落地）

1. **`segment_index` 重新编号**：已确认 `chatHistorySegment` 主键为 `(conversation_id, segment_index)`，且 `UNIQUE(conversation_id, segment_id)`，`segment_index` 仅在单个 conversation 内唯一。合并时必须在目标 conversation 内重新连续编号，避免与其现有 segment 撞主键。
2. **压缩 checkpoint 边界重算**：不能直接把两个 conversation 各自独立生成的 `summary_json` 简单拼接——需要重新决定"合并后的对话在哪些位置需要压缩边界"，或者保守起见暂不重新压缩，先把所有原始消息合并进未压缩状态，后续压缩自然发生。
3. **外键/引用同步更新（已确认具体表，不是"待排查"）**：
   - `subagentIdentity`、`subagentRun`、`subagentMessage` 三张表均以 `parent_conversation_id` 作为业务外键，**数据库层面没有声明 FK 约束**，合并/删除旧 conversation 不会自动级联更新或报错——是**静默产生孤儿数据**的风险点，必须手动批量重写这三张表的 `parent_conversation_id` 字段指向目标 conversation id。
   - `chatHistoryShare` 是 `FOREIGN KEY(conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE`，删除源 conversation 会自动带走其分享记录；若要保留分享状态，必须在删除源 conversation **之前**把分享 token 迁移到目标 conversation。
   - `chatHistoryMessageFts`/`chatHistorySegmentFts` 两张 FTS 表需要针对合并后的新 `segment_index` 重新生成索引行（原按旧 index 存的行需一并重写或删除重建）。
4. **不可逆性兜底**：迁移前必须自动创建可回滚的备份（比如导出旧数据快照），迁移脚本要支持 dry-run 预览"将要合并哪些 conversation、结果长什么样"，用户确认后才真正执行；不允许无声无息地不可逆变更用户历史数据（这是与 parent PRD "不丢失历史"核心原则的强绑定要求）。
5. **边缘场景确认**：迁移前扫描是否存在"同一 cwd 下多个 conversation 内容差异很大、疑似并非同一项目连续工作"的情况，如有，需要有让用户确认/排除的步骤，而不是无脑全合并。

## Background（源码核实后修正）

现状核实：LiveAgent 中"workspace"对应源码里的 `WorkspaceProject`（`crates/agent-gui/src/pages/ChatPage.tsx`），与单条对话 `chatHistory` 是一对多关系；"新建对话"的实际触发点是 `activateWorkspaceProject(project, { startConversation: true })` / `startNewConversationActionRef`。也就是说，同一个 `WorkspaceProject.path`（cwd）之下，历史上可能已经积累了多条 `chatHistory` 会话记录。目标改造为：**同一 `WorkspaceProject` 收敛为一条持久对话**，历史上此前分散在多条 `chatHistory` 下的内容需要有明确的呈现/合并策略，并补充仅索引用户消息的搜索能力。

历史存储核实（已用 Read/Grep 逐字段核实，非文档转述）：`chatHistoryMessageFts` 这张 FTS5 表**已经包含 `role` 列**（`UNINDEXED`，即存储但不参与全文匹配，可直接用于 `WHERE` 过滤）。这意味着"仅搜索用户消息"**零 schema 改动**，只需要在现有查询上追加 `WHERE role = 'user'` 条件，不需要新建索引或表结构变更。详见 `tiered-memory-architecture/design.md` 第 2 节。

## Goal

1. 将同一 `WorkspaceProject` 下的对话收敛为一条持久线程：移除"新建对话"入口，明确旧多会话数据的呈现/合并策略。
2. 新增历史搜索功能：仅检索用户（`role=user`）发出的消息，不检索模型响应；命中后可跳转定位到对话内原始上下文位置，优先复用现有 `chatHistoryMessageFts` 索引。

## Requirements

### R1 去除新建对话入口，收敛为单持久对话（数据合并，方案 A）
- UI 层移除"新建对话"按钮/菜单项（对应源码 `activateWorkspaceProject({ startConversation: true })` 触发路径）。
- 迁移采用**方案 A：数据合并**（决策依据见上方 Architecture Decision）：将同一 `WorkspaceProject.path` 下的历史 `chatHistory` 会话，按时间顺序把 segment 数据迁移合并进一条目标 conversation，并按 Architecture Decision 中的风险清单逐项处理（segment_index 重新编号、压缩边界重算或保留原始未压缩状态、外键引用同步更新、迁移前备份+dry-run+用户确认）。
- 必须保证用户此前的历史内容不丢失、可查看；迁移全流程需可审计（记录迁移前后的映射关系，供出问题时排查）。
- workspace 打开后直接进入该唯一（合并后的）持久对话线程，无需选择/创建对话的中间步骤。

### R2 用户消息历史搜索
- 搜索范围：仅索引 `role=user` 的消息内容；不索引/不返回 assistant 响应内容（原因：响应消息量大且信噪比低，检索价值有限，此为明确的产品取舍，非技术限制导致的妥协）。
- **已确认** `chatHistoryMessageFts` 的 FTS5 表结构中就有 `role` 列（`UNINDEXED`），"仅搜索用户消息"只需在现有查询上追加 `WHERE role = 'user'`，不需要扩展表结构或建二级索引，实现层面直接对齐这个结论即可，无需再评估替代方案。
- 索引与对话记录必须同源，读取自本 workspace 收敛后的持久对话数据（衔接 `tiered-memory-architecture` 关于 Record 层的核实结论），不允许出现单独的、可能与实际对话不一致的搜索副本数据。
- 搜索交互：关键词输入 → 返回匹配的用户消息列表（含时间戳、消息片段高亮）→ 点击后跳转到对话内该消息的原始位置并高亮展示上下文。
- 搜索响应时间：在正常历史规模（数千条消息量级）下应有可用的交互延迟；现有 FTS 已有 "lazy refresh"（搜索前按 batch 刷新 stale segment，避免全量回填阻塞）机制可复用，具体阈值在 design 阶段结合该机制给出。

### R3 UI 呈现
- 参考 LiveAgent 现有对话界面观感，仅做结构调整（去掉新建对话入口，新增搜索入口），不改变整体视觉风格。
- 搜索入口建议放置在对话顶部或侧边栏，具体交互位置在 design 阶段确定原型。

## Acceptance Criteria

- [ ] 目标 workspace 内找不到"新建对话"入口，且该 workspace 此前产生的所有对话内容都能在同一（数据层面真实合并的）持久对话线程中查看到，消息顺序与原始时间顺序一致。
- [ ] 迁移前对将要合并的历史数据有 dry-run 预览与用户确认步骤，且有可回滚的备份；迁移过程不会静默丢失任何历史消息。
- [ ] 迁移后，子代理运行记录、历史分享、pin 状态等原本关联旧 conversation id 的数据，仍能正确关联到合并后的目标 conversation，不产生孤儿数据。
- [ ] 输入关键词搜索，返回结果仅包含用户发出的消息，不包含 assistant 响应。
- [ ] 点击某条搜索结果，能跳转到对话内该消息的原始位置并高亮展示。
- [ ] 搜索结果与实际对话内容一致（不存在"搜得到但对话里找不到"或反之的情况）。

## Out of Scope

- 对 assistant 响应消息的搜索（明确不做，见 R2）。
- 语义/向量搜索（本期为关键词全文检索，不要求语义匹配）。
- 跨 workspace 的搜索。

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- 数据合并（方案 A）的具体迁移脚本设计（segment 重新编号规则、压缩边界重算策略、外键更新顺序）、`chatHistoryMessageFts` 是否已存储 `role` 字段等技术决策，判断为复杂任务，规划阶段需补充 `design.md`。
- 遵守 parent PRD 的「Ground Rules」：源码仅供可行性验证，禁止直接复制代码，迁移脚本等必须原创实现。
- **源码参考**：本仓库 `LiveAgent-main/`（对应 https://github.com/Stack-Cairn/LiveAgent ）。关键文档：`docs/features/history-compaction.md`。关键源码：`crates/agent-gui/src/pages/ChatPage.tsx`（`WorkspaceProject`、`activateWorkspaceProject`、`startNewConversationActionRef`）、`crates/agent-gui/src-tauri/src/commands/` 下的历史相关 command（design 阶段需用 Glob 定位实际文件名核实字段级 schema，本 PRD 未逐字段确认）。依赖 `tiered-memory-architecture` 关于 Record 层现状评估的结论。
