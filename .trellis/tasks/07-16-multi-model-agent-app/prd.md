# 多模型协作式 Agent 应用（基于 LiveAgent 改造）

## Background

当前 LiveAgent 的 UI 观感符合预期，但作为"通用编码 Agent 应用底座"（对标 Codex / Cursor Agent / Windsurf 一类产品）时，存在三个体验缺口：

1. 对话粒度设计成"多新建对话"——源码中 `WorkspaceProject`（`crates/agent-gui/src/pages/ChatPage.tsx`）与单条 `chatHistory` 会话是两个概念，一个 workspace project 下可挂多个 conversation，`activateWorkspaceProject(project, { startConversation: true })` 即为"新建对话"的实际触发点。这导致同一 workspace 的上下文被人为切碎成多条独立会话。
2. 一个 conversation 只能绑定一个模型贯穿全程（`ChatHeader.tsx` 的 `currentModelLabel`/`modelOptions` 是单选下拉），无法按任务阶段（设计 / 调研 / 编码 / 审计）匹配最合适、最经济的模型。**但源码内 Subagent「Agent」工具已经支持逐个子代理指定 `providerId`/`model`**（`lib/subagents/agentTool.ts`、`types.ts`），阶段化多模型所需的底层"多模型并行调用"能力大概率已经存在，改造重点是编排层而非模型调用层，具体判断留给 `staged-multi-model-workflow` 的 design 阶段。
3. 已有的差异化能力（Skills+ClawHub 生态、Multi-agent worktree 隔离 + apply_policy、Memory 分级与置信度机制）需要被保留并整合进新的交互模型，而不是在改造中被简化掉。**这三者在当前源码中均已是较成熟的实现**（`docs/features/skills-and-mcp.md`、`docs/features/tools.md` 的 Subagent 一节、`docs/features/memory.md`），改造应优先复用现有实现，只在缺口处补新能力。

**重要修正（源码核实后）**：当前 LiveAgent 的历史压缩**不是**简单粗暴的"总结后删除原文"。V3 Segment 模型下（`docs/features/history-compaction.md`），压缩产生的 `summary_json` 写入新 segment，旧 segment 原样保留在 `chatHistorySegment` 表中，并未被删除；额外还有一套**确定性文件操作账本（File Ledger）**作为 LLM 摘要之下的硬地板，专门弥补摘要"会漏、会幻觉"的问题。这比本 PRD 最初假设的"Claude Code 式有损压缩"风险更小，`tiered-memory-architecture` 的改造重点应调整为：评估现有 segment/summary/file-ledger 机制是否已满足"不丢失"要求、以及如何让 `Memory` 系统（已有 confidence/supersedes/scope 契约）承担"结构化事实"这一层，而不是从零另起一套存储。

本任务是这四类能力改造的总入口（parent task），实际交付拆分到四个可独立验收的 child task。

## Source Reference（源码实锤，供四个 child task 复用）

| 概念 | 源码位置 | 关键结论 |
|---|---|---|
| Workspace / 对话模型 | `crates/agent-gui/src/pages/ChatPage.tsx`（`WorkspaceProject`、`mergeWorkspaceProjectsWithHistory`、`findWorkspaceProject`） | workspace 与 conversation 是一对多，"新建对话"= `activateWorkspaceProject({ startConversation: true })`。 |
| 历史与压缩 | `docs/features/history-compaction.md`；表 `chatHistory`/`chatHistorySegment`/`chatHistoryMessageFts`/`chatHistorySegmentFts`；`lib/chat/compaction/fileLedger.ts` | segment 只增不删，压缩只影响"是否被摘要引用"；message 级 FTS 已存在。 |
| Memory 系统 | `docs/features/memory.md`；`src-tauri/src/services/memory/`；`~/.liveagent/memory/` + `memory-index.sqlite3` | scope(global/project) + type(user/feedback/project/reference/daily) + confidence 契约（`mutations/evidence.rs`）+ supersedes/conflicts_with，均已实现。 |
| Subagent / Agent 工具 | `docs/features/tools.md` Subagent 一节；`lib/subagents/{types,agentTool,run,policy}.ts` | 已支持 `mode: readonly/worktree`、`applyPolicy: none/explicit/auto`、`allowedOutputPaths`，且**每个子代理可各自指定 `providerId`/`model`**。 |
| Skills/ClawHub | `docs/features/skills-and-mcp.md`；`src-tauri/src/services/skills/*`；runtime root `~/.liveagent/skills` | `SkillsManager` 全套 action 已实现；写路径受 `skills_write_guard()` 串行化，安装走 stage-then-swap。 |
| 模型选择 UI | `pages/chat/components/ChatHeader.tsx`（`currentModelLabel`、`modelOptions`） | 已是常驻展示 + 下拉切换的成熟组件，可作为"阶段+模型"常驻状态位的改造基础。 |

以上结论以 `docs/architecture/*`、`docs/features/*` 与对应源码 grep 结果为准；四个 child task 的 PRD 已据此更新，design 阶段如发现更细节的出入，继续回写。

## Ground Rules（开发红线，全部 child task 强制遵守）

1. **LiveAgent 源码仅作可行性验证与设计思路参考，禁止直接复制代码**。本仓库 `LiveAgent-main/`（对应 https://github.com/Stack-Cairn/LiveAgent）用于回答"某个机制是否已经被验证可行、大致怎么设计的"，例如 apply_policy 三档语义、File Ledger 的确定性账本模式、子代理并发调度模型——这些是可以合理借鉴的**架构经验**，不是代码本体。
2. **本项目的具体实现必须原创编写**，不得从 `LiveAgent-main/` 复制、粘贴、改名后接入本项目代码库；技术栈也不预设必须与 LiveAgent 一致（是否用 Rust/Tauri/Go 等留给各 child task 的 design 阶段自行判断，不因为参考了 LiveAgent 就默认继承其技术栈）。
3. design.md / implement.md 中引用源码时，**只允许引用"文件路径 + 行为描述"**，不得整段粘贴源代码到本项目的文档或代码库中。
4. 尊重原项目的开源许可与著作权，改造过程中如需引用其文档原文，遵循合理引用范围，不做整篇转载。

四个 child task 的 PRD 在涉及"源码参考"处均已注明遵守本条款，不重复展开全文。

## Goal

把 LiveAgent 从"单对话 + 单模型"的通用助手形态，改造为"单工作空间持久对话 + 阶段化多模型协作 + 分层记忆 + 可审计 worktree 执行"的编码 Agent 应用底座，同时保留并强化 Skills/ClawHub 生态位。

## Scope（本次改造覆盖）

- 去除"新建对话"入口，每个 workspace 收敛为一个持久默认对话。
- 新增"用户消息历史搜索"（仅索引 user 消息，不索引 assistant 响应）。
- 设计并落地分层记忆架构：Record（原始事件日志，只增不改）/ 结构化记忆（原子事实，带 confidence / source_quote / supersedes）/ 滚动摘要（阶段性检查点），解决"上下文有限 vs 记忆不丢失"的矛盾。
- workspace 级"阶段-模型"映射配置，替代原有的单一模型选择入口；阶段至少覆盖设计、技术调研、编码实现、审计四类，且需支持用户自定义扩展/裁剪阶段。任务以异步子代理链形式派发执行，主对话线程始终保持可交互、不被阻塞。
- 复用并暴露 Multi-agent 的 readonly/worktree 模式与 apply_policy（none/auto/explicit + allowed_output_paths）作为阶段执行引擎。
- 保留 Skills 面板与 ClawHub 检索/安装能力，并支持将 Skill 挂载到具体阶段（例如审计阶段挂载安全检查类 Skill）。

## Out of Scope（本次不做，后续可另开任务）

- 完全自动、无需任何确认的任务识别与派发（保留确认环节或用户显式触发，见 `staged-multi-model-workflow` R2）。
- 多 workspace 之间的记忆共享/迁移。
- 计费 / 用量统计面板。
- 结构化记忆抽取所用的"小模型自动抽取"流水线的具体 prompt 调优（本期先定架构和接口，抽取质量作为后续迭代项）。

## Requirements

### R1 单工作空间持久对话 + 搜索
- 移除"新建对话"按钮/入口，workspace 打开即进入唯一持久对话线程。
- 新增历史搜索框，仅全文检索 `role=user` 的消息内容；命中后可跳转并定位到对话内原始位置。
- 搜索索引与对话记录同源（同一份 Record 层数据），不允许出现"搜索结果和实际对话内容不一致"。

### R2 分层记忆架构
- Record 层：workspace 内所有消息 append-only 持久化，永不因为"压缩"或"总结"被删除或改写。
- 结构化记忆层：原子事实条目，至少包含 `type`（project/reference/feedback 等）、`confidence`、`source_quote`、`supersedes`/`conflicts_with`；新结论覆盖旧结论走 `supersedes`，禁止同一事实产生多条互相矛盾且未关联的记录。
- 滚动摘要层：按阶段/任务节点生成检查点摘要，可随时基于 Record 层重新生成，不作为唯一真相源。
- 每轮请求的上下文组装策略：结构化记忆全量（数量可控）+ 最近 N 轮原始对话（滑动窗口）+ 按当前输入触发的 Record 层检索片段；任何被"未拉入本轮上下文"的历史内容必须仍可通过搜索/检索找回，不允许物理丢失。

### R3 阶段化多模型工作流（异步任务流水线，主线程不阻塞）
- workspace 设置新增"阶段-模型映射"配置项：每个阶段可独立配置 provider/base_url/api_key/model_name（统一 OpenAI 兼容接口抽象），并指定该阶段默认的 Agent 执行模式（readonly / worktree）。
- 默认阶段模板覆盖：设计（高智力模型，readonly）、技术调研（善搜索模型，readonly）、编码实现（经济模型，worktree）、审计（强模型，readonly，读 worktree diff）；用户可增删改阶段。
- **主对话线程持续可交互，不因阶段任务执行而阻塞**：识别到值得走完整流程的需求后，以独立子代理链的形式在后台派发执行，用户可以继续正常对话、发起其他需求，多条任务流水线可并行推进，通过状态卡片实时展示各自所处阶段与使用模型。
- 阶段之间的交接物是结构化记忆条目/产物（决策清单、检查清单、diff），而不是原始对话全文转发。

### R4 Worktree 隔离与 apply_policy
- 编码阶段默认在独立 git worktree 中执行，产出通过 `apply_policy`（none/auto/explicit）与 `allowed_output_paths` 控制是否、以及如何合并回主分支。
- 审计阶段默认 `apply_policy=none`（先不合并），只有审计通过后才允许转为 `auto`/`explicit` 合并；不通过则自动打回编码阶段重试，不需要用户手动重新发起。
- 每次变更需可追溯"由哪条任务流水线、哪个阶段、哪个模型产生"，便于审计定位责任范围。

### R5 Skills + ClawHub 生态保留与阶段绑定
- 保留 Skills 管理面板（本地 Skill 的增删查、校验、打包）与 ClawHub 检索/安装能力。
- 支持将 Skill 与具体阶段绑定（例如编码阶段挂载项目代码规范 Skill，审计阶段挂载安全检查类 Skill），绑定关系随 workspace 配置持久化。

## Acceptance Criteria

- [ ] 某 workspace 内不存在"新建对话"入口，且历史全部可见于同一持久对话线程。
- [ ] 可通过关键词搜索到历史中某条用户消息，且仅返回用户消息（不含 assistant 响应），点击后能跳转到对话内对应位置。
- [ ] 连续多轮对话超出单次上下文窗口后，模型仍能通过结构化记忆/检索机制正确回答"之前提过的需求/已知问题"类问题，且可验证该内容未被物理删除（可在 Record 层查到原文）。
- [ ] workspace 设置中可为设计/调研/编码/审计四个阶段分别配置不同模型，并且原有的全局"切换模型"入口已被该配置取代。
- [ ] 用户在某条任务流水线运行期间（如编码/审计阶段）向对话发送新消息，能立即获得正常响应，不出现等待/阻塞；可同时存在多条独立运行的任务流水线。
- [ ] 每条任务流水线以状态卡片实时展示"当前阶段 + 使用中的模型"，随阶段推进同步更新，无需用户手动刷新。
- [ ] 编码阶段在独立 worktree 中执行，审计不通过时改动不会自动合入主分支；审计通过后可按配置策略合并。
- [ ] Skills 面板与 ClawHub 搜索/安装功能可用，且可以将某个 Skill 指定为"仅在某阶段生效"。

## Child Tasks

- `07-16-workspace-single-thread-search` — 单工作空间会话与用户消息搜索
- `07-16-tiered-memory-architecture` — 分层记忆架构（Record/结构化记忆/滚动摘要）
- `07-16-staged-multi-model-workflow` — 阶段化多模型工作流与 Worktree 编排
- `07-16-skills-clawhub-integration` — Skills + ClawHub 生态与阶段绑定

子任务之间的依赖关系（非强制顺序，但建议顺序推进）：
1. `tiered-memory-architecture` 是其余三者的地基（对话记录、搜索、阶段交接都依赖它），建议优先启动。
2. `workspace-single-thread-search` 依赖记忆架构的 Record 层落地。
3. `staged-multi-model-workflow` 依赖记忆架构提供"阶段交接产物"的读写接口。
4. `skills-clawhub-integration` 相对独立，可与其他三者并行，但"阶段绑定"部分需等 `staged-multi-model-workflow` 定义好阶段模型后再对接。

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- 本 parent task 不直接承担实现工作（除非另有新增的跨子任务集成工作），实现落在四个 child task 内；跨子任务的集成验收由 parent 负责。
- 每个 child task 是否需要 `design.md`/`implement.md` 视复杂度在其自身规划阶段判断。
- **源码核实已完成**（见上方 Source Reference 表）：LiveAgent 源码位于本仓库 `LiveAgent-main/`（对应 https://github.com/Stack-Cairn/LiveAgent ），自带 `LiveAgent-main/docs/` 架构文档，四个 child task 已按文档 + 关键源码 grep 结果回写。后续 design 阶段如需更细粒度确认（如具体字段类型、迁移脚本细节），直接读 `LiveAgent-main/docs/features/*.md` 对应章节，或用 Grep 定位 `docs/reference/source-map.md` 里列出的文件。
