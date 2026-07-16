# 分层记忆架构（Record/结构化记忆/滚动摘要）

## Parent

`07-16-multi-model-agent-app`（多模型协作式 Agent 应用）

## Background（源码核实后修正）

最初假设 LiveAgent 存在"Claude Code 式 auto-compact 丢原文"的风险，需要从零建一套三层记忆架构。**拉取源码（`LiveAgent-main/`）核实后，这个假设不成立，需要修正问题定义**：

1. **Record 层大部分已存在**：V3 Segment 模型下（`docs/features/history-compaction.md`），历史存于 `chatHistory`（conversation header）+ `chatHistorySegment`（append 的分段消息），压缩产生的 `summary_json` 只是新增一个 segment 字段，**旧 segment 不会被删除**；另外还有 `chatHistoryMessageFts` / `chatHistorySegmentFts` 两级 FTS 索引已经落地。
2. **确定性文件账本（File Ledger）已存在**，专门解决"LLM 摘要会漏、会幻觉"问题：`lib/chat/compaction/fileLedger.ts` 在压缩时确定性扫描被折叠消息里的 `Read`/`Write`/`Edit`/`Delete` 工具调用，生成一份不依赖模型生成、不会幻觉的"文件改动下界清单"，随 checkpoint 注入 system prompt。这正是我们想要的"防止摘要丢细节的硬地板"模式，且已经有生产级实现可参考/复用。
3. **结构化事实记忆已存在，且已有回合级自动抽取管线**：`docs/features/memory.md` 描述的 Memory 系统不是待建能力——`scope`(global/project) + `type`(user/feedback/project/reference/daily) + confidence 契约（high 需要 ≥5 字符逐字引用，否则自动降级并标记 `auto_downgraded`）+ `supersedes`/`conflicts_with` 均已实现；更关键的是**回合后静默提取（SubmitMemoryPlan 协议）已经存在**：每轮对话结束后台触发抽取引擎（`src/lib/chat/memory/extractionEngine.ts`），模型对末几轮对话生成结构化记忆计划并单次 `memory_apply_batch` 落盘，全程无需人工触发。

**问题因此被重新定义为**：现有「Record（segment+FTS+file ledger）+ Memory（结构化事实+自动提取）」两套系统，是否已经满足"永不丢失 + 长任务不失忆"的目标；如果满足，本任务的工作是**打通/复用**而非**重新发明**；如果不满足，差距具体在哪，才是设计阶段要精确定位的问题。

## Goal

1. 评估现有 History（segment/compaction/file-ledger/FTS）与 Memory（结构化事实+自动提取）两套系统组合后，是否已经覆盖"任意历史内容不物理丢失，且模型长任务中能回忆需求/已知问题/自己做过什么"的目标；找出真实缺口。
2. 针对缺口做最小必要的扩展，而不是重新实现一套三层架构；明确"阶段化多模型工作流"所需的"阶段交接结构化产物"应该写入哪里（现有 Memory store 还是新结构）。
3. 保证扩展后，每轮实际喂给模型的上下文体积仍然可控。

## Requirements

### R1 Record 层缺口评估
- 核实：`chatHistorySegment` 是否真的对任意长度的对话做到"append-only、旧数据不因压缩被删除"；`chatHistoryMessageFts` 是否已支持按 `role` 过滤查询（供 `workspace-single-thread-search` 直接复用，避免重复建索引）。
- 核实：`workspace-single-thread-search` 任务要求"合并同一 workspace 下多个历史 conversation 为一个持久线程"，是否可以通过"新会话追加 segment 到同一 `chatHistory` id"或"多 conversation 按时间线虚拟拼接展示"实现，二者对现有 schema 的改动成本不同，需在 design 阶段给出选型结论并说明理由。
- 若现有 FTS/segment 机制已足够覆盖"不丢失、可检索"的需求，本项验收为"确认现状满足要求，无需新增存储"，并在 `design.md` 写明复核依据（具体表结构、查询验证过程）。

### R2 结构化记忆层：复用现有 Memory，而非新建
- 优先结论：`staged-multi-model-workflow` 里"阶段交接的结构化产物"（决策清单、技术结论、审计反馈）**应直接写入现有 Memory store**，用 `scope=project` + 对应 `type`（project/reference/feedback），复用已有的 confidence 契约与 `supersedes`/`conflicts_with` 机制，不新建平行存储。
- 需要评估现有**回合后自动提取管线**（`extractionEngine.ts`、`SubmitMemoryPlan` 协议）的抽取范围/提示词是否覆盖"任务进展类事实"（如"已完成了哪些实现步骤""当前已知的 bug"），还是仅偏向"用户偏好/长期反馈"类事实；如覆盖不足，需要设计扩展点（新增 prompt 分支或扩展 `type` 语义），而不是绕开现有管线另起一套抽取逻辑。
- 容量上限与去重：沿用 Memory 现有的 quota 阶梯（`ordinary memory` 每 scope 上限 500，`organizer` 的 scan→cluster→plan→gate→apply 流水线已负责去重/合并），评估是否需要针对"项目任务状态"类记忆调整配额或聚类策略。

### R3 滚动摘要/检查点：评估是否需要独立于 File Ledger 之外的"决策账本"
- 现有 File Ledger 只覆盖确定性可解析的文件级操作（`Read`/`Write`/`Edit`/`Delete`，且排除 `Glob`/`Grep`/`List`/`Image`/shell），不覆盖"阶段切换记录""哪个模型在哪个阶段做了什么决策"这类非文件操作事实。
- 评估是否需要参照 File Ledger 的设计模式（确定性扫描、非 LLM 生成、作为摘要之下的硬地板、有上限与驱逐策略）新增一个轻量"阶段/决策账本"，专门追踪"任务流水线 + 阶段切换 + 使用模型 + 产出摘要"这条线（注意：`staged-multi-model-workflow` 采用异步多任务流水线模型，可能同时存在多条并行流水线，账本需要按"任务流水线 id"区分，不能只按单一全局阶段状态记录），供其可追溯性要求使用。这是本任务与 `staged-multi-model-workflow` 的关键接口，需要在两份 design.md 中对齐。

### R4 上下文组装策略（在现有机制基础上查缺补漏）
- 核实现有"resume context 构建"（`docs/features/history-compaction.md` 的 `resume context` 阶段）已经做到"summary + 未覆盖 tail messages"注入 system prompt；本任务只需评估是否要在此基础上**追加"结构化记忆（Memory）overview 注入"**（已有 `memory_index_overview` 机制，见 `docs/features/memory.md` 召回路径）与本次改造新增内容的组合是否已经足够，而不是重新设计一套组装管线。
- 若现状已能满足"上下文体积可控 + 长对话不失忆"，本项交付物是一份"现状复核报告"（design.md 内），而非新代码。

## Acceptance Criteria

- [ ] 产出一份现状核实结论：Record 层（segment+FTS+file ledger）与 Memory 层（结构化事实+自动提取）组合后，哪些目标已满足、哪些存在真实缺口，附具体源码路径与验证方式。
- [ ] 明确"阶段交接结构化产物"写入位置的最终决策：复用现有 Memory store（`scope=project`）still 是新建存储，并说明理由。
- [ ] 若现有回合级自动提取的抽取范围不覆盖"任务进展类事实"，给出具体扩展方案（prompt/type 扩展）并验证扩展后能正确抽取一次模拟的"需求变更两次"场景，最终只保留一条当前生效记录且可追溯 `supersedes` 链。
- [ ] 明确是否需要新增"阶段/决策账本"，如需要，给出与 File Ledger 一致的设计约束（确定性、非 LLM 生成、有上限驱逐策略）。
- [ ] 长对话场景（超出单次上下文窗口）下，向模型提问"之前提过的某个需求/已知问题"，模型能给出正确答案，且答案可定位到具体 segment 原文或 Memory 条目。

## Out of Scope

- 重新设计/替换现有 `chatHistorySegment`、FTS、compaction 的整体 schema（除非现状评估证明确有必要，且需单独评审）。
- 结构化记忆自动抽取的具体 prompt 精调（除非确认需要扩展抽取范围，此时只做接口/触发点设计，文案调优留待后续迭代）。
- 跨 workspace 的记忆共享。
- 自动阶段路由 / 完全无确认的任务派发（见 `staged-multi-model-workflow`）。

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- 本任务是 `workspace-single-thread-search`、`staged-multi-model-workflow` 的地基，建议优先启动；且本任务的核实结论（尤其"阶段账本"是否需要新建）直接决定 `staged-multi-model-workflow` R4 的实现方式，两者 design 阶段需要互相同步。
- 是否需要 `design.md`/`implement.md`：判断为复杂任务，但重点从"设计新存储"转为"评估现状+定位缺口+最小扩展方案"，`design.md` 应以现状核实结论为主体。
- 遵守 parent PRD 的「Ground Rules」：源码仅供可行性验证，禁止直接复制代码。
- **源码参考**：本仓库 `LiveAgent-main/`（对应 https://github.com/Stack-Cairn/LiveAgent ）。关键文档：`docs/features/history-compaction.md`、`docs/features/memory.md`。关键源码：`crates/agent-gui/src/lib/chat/compaction/fileLedger.ts`、`crates/agent-gui/src/lib/chat/memory/extractionEngine.ts`、`crates/agent-gui/src-tauri/src/services/memory/`、`crates/agent-gui/src-tauri/src/commands/chat_history.rs`（历史表实际 schema 需在 design 阶段用 Read 工具核实字段级细节，本 PRD 未逐字段列出）。
