# Design：阶段化多模型工作流与 Worktree 编排

Task: `07-16-staged-multi-model-workflow`

> **Ground Rules 提醒**：以下对 LiveAgent 源码的引用仅描述"路径 + 行为"，不含源代码片段。编排层代码需独立编写。

## 1. 结论先行

本任务交付一个**编排层**——架在现有子代理基础设施之上，把"识别需求 → 派发流水线 → 阶段顺序推进 → 状态实时展示"串起来的中间层。底层并发调度、worktree 隔离、run 持久化、Message Bus 等能力已验证可用，编排层只做"按阶段顺序自动接力"这一件新事。

| 交付物 | 性质 | 依赖 |
|---|---|---|
| **阶段-模型映射配置** | workspace 级配置面板 + 数据结构 | 独立，可先行 |
| **任务流水线编排器** | 本任务核心新建：状态机 + 阶段接力 + 失败重试 | 依赖阶段配置 + 子代理基础设施 |
| **主线程状态卡片** | 扩展现有 subagent card 协议 | 依赖编排器的状态输出 |
| **Pipeline Ledger 写入** | 编排器在阶段切换时确定性写入 | 依赖 `tiered-memory-architecture` 的 Pipeline Ledger 定义 |

### 1.1 核心源码核实结论（编排层设计的地基）

以下事实已从 `src/lib/subagents/` 目录的直接 Read/Grep 核实，直接决定编排层的设计形态：

| 事实 | 来源 | 对设计的影响 |
|---|---|---|
| **SubagentSpec 不含 per-agent provider/model** | `types.ts` 的 `SubagentSpec` 类型：字段有 `id`、`prompt`、`mode`、`applyPolicy`、`allowedOutputPaths`、`resume`、`retainWorktree`，**没有** `providerId` 或 `model` | **关键约束**：同一次 Agent 工具调用的所有子代理共享父对话的 provider/model。要让不同阶段用不同模型，编排层必须**分多次独立调用**，不能在同一次 `agents[]` 数组里混合不同模型 |
| **providerId/model 在 SubagentRuntimeConfig 层设定** | `agentTool.ts` 第 185-186 行、309-310 行：`SubagentRuntimeConfig.providerId/model` → 传入 `SubagentRunEnvironment`，全程不区分 agent | 编排层需要为每个阶段构造独立的 runtime config（或扩展现有接口） |
| **Agent 工具支持最多 8 个并行子代理** | `types.ts` 第 9 行：`MAX_AGENTS = 8`；`scheduler.ts`：Semaphore(maxParallelSubagents=8) | 链条内顺序推进（最多 4 阶段）+ 链条间并行（多条流水线），在 8 并发上限内可控 |
| **run 持久化在每个 turn 边界增量保存** | `run.ts` 第 189-240 行：`schedulePersist()` 在每轮 turn 边界调用 `saveRunState()`，持久化 status/roundCount/toolCallCount 等 | 编排器可以安全地"派发后释放"，run 状态在数据库中不会丢；用户继续对话不影响进行中的子代理 |
| **SendMessage 在下一轮 turn 边界投递** | `sendMessageTool.ts` 第 74 行描述：消息记录在下一轮 turn 边界投递，不会唤醒空闲 agent | 编排器的阶段接力不能依赖 SendMessage 触发下一段——需要编排器主动发起下一段 Agent 调用 |
| **worktree 模式创建隔离 git worktree** | `run.ts` 第 443-459 行：`env.worktree.create()` → 在 worktree.workdir 下 `createChildToolRegistry` → `selectWorktreeTools` | 编码阶段天然隔离；审计阶段以 readonly 读取 diff |
| **子代理工具集从父对话的 baseTools 派生** | `agentTool.ts` 第 215-218 行：`selectReadOnlyTools(baseTools)`；`run.ts` 第 453-457 行：worktree 时 `selectWorktreeTools(childRegistry)` | **当前没有 per-agent skills 过滤**——所有子代理看到同样的 skills。阶段绑定 skill 需要扩展（见 `skills-clawhub-integration` 的 design） |
| **SubagentRunSummary 持久化了完整的追溯字段** | `types.ts` 第 62-90 行：`providerId`、`model`、`workdir`、`worktreeRoot`、`branchName`、`mode`、`status` 等 | Pipeline Ledger 只需存 `subagentRunId` 指针，详细信息从 SubagentRunSummary 读取 |

## 2. 阶段-模型映射配置（R1）

### 2.1 数据结构

```
workspace 阶段配置（workspace 级持久化）
├── stages: StageConfig[]
│   每个 StageConfig:
│   ├── id: string          ← 阶段唯一标识（如 "design", "research", "coding", "audit"）
│   ├── label: string       ← 显示名（如"设计"、"编码"）
│   ├── providerId: string  ← 绑定的 provider
│   ├── model: string       ← 绑定的 model name
│   ├── mode: "readonly" | "worktree"
│   ├── applyPolicy: "none" | "explicit" | "auto"
│   ├── allowedOutputPaths: string[]  ← mode=worktree 时的合并白名单
│   ├── required: boolean   ← 是否必经阶段
│   └── skillIds: string[]  ← 绑定的 Skill id 列表（对接 skills-clawhub-integration）
├── chain: string[]         ← 阶段执行顺序（引用 stage.id），如 ["design", "research", "coding", "audit"]
└── defaults: { ... }       ← 默认值（如 applyPolicy 默认 "explicit"）
```

### 2.2 默认模板

| 阶段 id | label | mode | applyPolicy | required | 说明 |
|---|---|---|---|---|---|
| `design` | 设计 | readonly | none | true | 高智力模型，产出决策清单/架构约定 |
| `research` | 技术调研 | readonly | none | false | 可选阶段，善搜索模型，产出技术结论 |
| `coding` | 编码实现 | worktree | explicit | true | 经济模型，在 worktree 中改代码 |
| `audit` | 审计 | readonly | none | true | 强模型，读 diff 审查 |

用户可增删阶段、调整顺序、修改 required 标记。模板仅作为初始默认值。

### 2.3 与现有"全局模型切换"的关系

原有全局"切换模型"入口被本配置面板**取代**。provider/model 配置从全局下沉到 workspace + 阶段粒度。主对话线程自身也需要一个 provider/model（用于编排对话），设为 workspace 配置中的一个独立字段（如 `orchestratorProviderId` + `orchestratorModel`）。

## 3. 任务流水线编排器（R2-R4 核心新建）

### 3.1 为什么不能直接用现有的 Agent 工具一次派发

核心原因已在上文 §1.1 核实：**Agent 工具的 `agents[]` 数组中所有子代理共享同一个 providerId/model**（来自 `SubagentRuntimeConfig`，在 registry 构建时设定）。

而本任务的需求是：设计阶段用高智力模型、编码阶段用经济模型、审计阶段用强模型——**不同阶段需要不同的 provider/model**。

因此编排器的实现方式是：**分多次独立的 Agent 调用，每次只派发当前阶段的一个子代理**，阶段之间由编排器主动接力。

### 3.2 编排器状态机

每条任务流水线（pipeline）是一个有限状态机：

```
                    ┌─────────────────────────────────────────────────┐
                    ↓                                                 │
[created] → [dispatched] → [design_running] → [design_done] → [research_running?] → ... → [coding_running] → [coding_done] → [audit_running] → [audit_done] → [completed]
                                                                                                                                                        ↑
                                                                                                                                                   [audit_rejected] → [coding_running] (重试)
                                    ↓ (任何阶段失败)                                                          ↓ (用户取消)
                              [failed]                                                                      [cancelled]
```

| 状态 | 含义 | 编排器动作 |
|---|---|---|
| `created` | 流水线已创建，等待派发 | 等待用户确认 |
| `<stage>_running` | 某阶段子代理正在运行 | 监控子代理 status，更新 Pipeline Ledger |
| `<stage>_done` | 某阶段正常完成 | 读取子代理 summary → 写结构化记忆 → 触发下一阶段 |
| `audit_rejected` | 审计拒绝 | 将审计问题清单注入编码阶段 prompt → 状态回到 `coding_running` |
| `completed` | 全流程完成 | 写 Pipeline Ledger 终态 → 通过 SendMessage 通知主线程 |
| `failed` | 某阶段异常失败 | 写 Pipeline Ledger 失败信息 → 通知主线程 |
| `cancelled` | 用户取消 | 清理 worktree（如有）→ 写 Pipeline Ledger |

### 3.3 阶段接力机制

编排器不能依赖 SendMessage 来触发下一阶段（SendMessage 在下一轮 turn 边界投递，不唤醒空闲 agent）。接力采用**编排器主动轮询/事件驱动**模式：

| 方式 | 说明 | 选择 |
|---|---|---|
| 方式 A：编排器轮询子代理 status | 定期检查 `SubagentRunSummary.status` 是否变为 `completed`/`failed` | **推荐**：简单可靠，复用现有的 run 持久化机制 |
| 方式 B：子代理完成后回调编排器 | 子代理 run 结束时触发回调 | 需扩展 run 基础设施，侵入性大 |

编排器在派发一个阶段后，进入等待状态（不阻塞主线程），通过轮询或事件检测该阶段子代理是否完成。完成后读取结果，写入结构化记忆（按 `tiered-memory-architecture` design.md §3 的映射表），然后派发下一阶段。

### 3.4 失败/打回重试

| 场景 | 处理 |
|---|---|
| 审计拒绝（正常路径） | 编排器读取审计阶段的 `type=feedback` 记忆条目（含 `conflicts_with`/问题清单），将其作为 context 注入编码阶段的 prompt，重新派发编码阶段。重试上限默认 2 次。 |
| 子代理运行失败（异常路径） | 编排器记录失败信息到 Pipeline Ledger，流水线进入 `failed` 状态，通知主线程。用户可手动重新触发或修改阶段配置后重试。 |
| 重试上限到达 | 流水线进入 `failed`，Pipeline Ledger 记录最终失败原因。 |

### 3.5 并发模型

| 维度 | 限制 | 来源 |
|---|---|---|
| 单条流水线内 | 阶段**顺序**推进，同一时刻只有一个阶段在运行 | 业务需求（设计→编码→审计的依赖关系） |
| 多条流水线间 | **并行**，受 Semaphore 限制 | `MAX_AGENTS = 8`（`types.ts`） |
| 流水线数量上限 | 同时活跃的流水线 ≤ 2（保守上限，避免 8 并发被占满） | 编排器配置项，可调 |
| 流水线与主线程 | **完全独立**，主线程的对话回合与流水线的子代理运行互不阻塞 | run 持久化在每个 turn 边界增量保存，跨轮可恢复 |

### 3.6 Pipeline Ledger 写入点

编排器在以下时点确定性写入 Pipeline Ledger（对应 `tiered-memory-architecture` design.md §5.2 的设计约束）：

| 事件 | Ledger 记录内容 |
|---|---|
| 流水线创建 | `pipeline_id`, `cwd`, `task_summary`, `created_at`, `stages`(配置快照) |
| 阶段开始 | `pipeline_id`, `stage_id`, `subagentRunId`, `providerId`, `model`, `started_at` |
| 阶段结束 | `subagentRunId`, `ended_at`, `outcome`(completed/failed/rejected), `summary`(简要输出摘要) |
| 流水线完成/失败 | `pipeline_id`, `final_status`, `finished_at` |

## 4. 主线程状态卡片（R3）

### 4.1 卡片数据来源

卡片状态直接从编排器的 pipeline 状态机 + Pipeline Ledger 读取，不需要额外的 UI 状态存储：

| 卡片字段 | 来源 |
|---|---|
| 任务简述 | Pipeline Ledger 的 `task_summary` |
| 当前阶段 | Pipeline Ledger 最后一条阶段记录的 `stage_id` |
| 使用模型 | Pipeline Ledger 对应阶段的 `model` |
| 运行状态 | 编排器状态机的当前状态 |
| 子代理摘要 | `SubagentRunSummary.summary`（最后一条） |

### 4.2 与现有 subagent card 协议的关系

现有 `subagent_card`/`subagent_batch`/`subagent_message` 渲染协议（`cards.ts`）已经能在对话流中展示子代理进度。编排器的卡片是这层之上的**聚合视图**：

- **现有卡片**：展示单次子代理运行的详情（输入 prompt、输出 summary、worktree diff）
- **流水线卡片**（新增）：聚合一条流水线的所有阶段，以进度条/阶段列表的形式展示全局进展

两者在 transcript 中穿插展示：流水线卡片更新时插入一条新的聚合消息（或更新最后一条流水线卡片消息），子代理详情卡片在对应阶段的位置保留。

### 4.3 "当前所有进行中任务"汇总视图

一个可展开的侧边列表，展示所有 `status` 非 `completed`/`failed`/`cancelled` 的流水线：

| 字段 | 说明 |
|---|---|
| 流水线列表 | 每条一行：任务简述 + 当前阶段 + 状态 badge |
| 点击展开 | 展示该流水线的完整阶段链进度 |
| 来源查询 | Pipeline Ledger 的 `WHERE pipeline_status IN ('running', 'waiting')` |

## 5. 任务派发触发方式（R2）

### 5.1 "识别+确认"模式（默认）

| 步骤 | 说明 |
|---|---|
| 识别 | 主线程编排模型在对话中判断用户需求是否"值得走完整阶段流水线"——检查标准：涉及代码改动 + 有明确目标 + 复杂度超过单轮可完成 |
| 确认 | 识别到后，编排模型向用户提出确认（如"这看起来是个需要设计→编码→审计的任务，要不要走流水线？"） |
| 派发 | 用户确认后，编排器创建一条新 pipeline，进入 `created` 状态 |

### 5.2 显式触发

用户可通过输入框的"发起为任务"操作直接创建流水线，不完全依赖模型判断。显式触发时跳过确认步骤，直接进入 `dispatched`。

### 5.3 本期不做

- 完全自动无确认派发（PRD Out of Scope）
- 模型识别准确率的专项优化（implement 阶段的前置检查项）

## 6. 阶段交接协议（R5）

### 6.1 结构化记忆写入（对接 tiered-memory-architecture）

阶段完成后，编排器读取子代理的 summary，按 `tiered-memory-architecture` design.md §3 的映射表写入 Memory store：

| 阶段 | Memory scope | Memory type | 写入时机 |
|---|---|---|---|
| 设计 | project | project | design_done 时 |
| 调研 | project | reference | research_done 时 |
| 编码 | 不写 Memory | — | 编码变更说明由 Pipeline Ledger 记录（确定性事实） |
| 审计 | project | feedback | audit_done 时（通过或拒绝） |

### 6.2 阶段间 context 传递

下一阶段的子代理 prompt 中注入上一阶段的产出：

| 传递内容 | 方式 |
|---|---|
| 设计阶段的决策清单 | 读取 Memory store 中 `type=project` 的最新条目 |
| 调研阶段的技术结论 | 读取 `type=reference` 的条目（如调研阶段被跳过则无此部分） |
| 编码阶段的 worktree diff | 审计阶段直接读取 worktree（因 worktree 保留至审计完成） |
| 审计拒绝的问题清单 | 读取 `type=feedback` + `conflicts_with` 条目，注入编码重试 prompt |

### 6.3 追溯链

Pipeline Ledger 的 `pipeline_id → [{stage, subagentRunId, model}]` 链条保证任一改动可追溯到"哪条流水线、哪个阶段、哪个模型"。SubagentRunSummary 的 `worktreeRoot`/`branchName` 可追溯到具体 git 分支。

## 7. 接口扩展需求（需与 skills-clawhub-integration 协调）

编排器在派发子代理时，需要能为每个阶段传入**不同的 Skill 可见范围**。当前 Agent 工具不支持 per-agent skills 过滤（§1.1 已核实）。

| 扩展点 | 说明 | 影响范围 |
|---|---|---|
| SubagentSpec 新增 `skillIds` 字段 | 在 `agents[]` 数组的每个 entry 中指定该子代理可见的 Skill 子集 | 本任务 + skills-clawhub-integration 共同依赖 |
| 或：编排器在 `createChildToolRegistry` 中过滤 | 编排器接管 worktree/readonly 工具注册表的构建，按阶段配置过滤 skills | 仅本任务内部，但侵入 run.ts 的工具构建路径 |

**建议方案**：扩展 SubagentSpec 增加 `skillIds` 字段（可选），当未指定时行为不变（继承父对话的全部 skills），指定时仅暴露列出的 skills。这样既向后兼容，又满足阶段绑定需求。

具体实现细节（schema 扩展、工具注册表过滤逻辑）留给 implement 阶段，本设计只确认**扩展点位置和行为契约**。

## 8. 遗留验证项（进入 implement 阶段前需确认）

1. **per-agent provider/model 的具体实现路径**：编排器是为每个阶段构造独立的 SubagentRuntimeConfig（需要多次 registry 构建），还是扩展 SubagentSpec 增加 per-agent provider/model 字段？两种路径的侵入性不同，需 implement 阶段评估。
2. **编排器的运行时载体**：编排器跑在哪里？是 Tauri 后端的独立服务（Rust），还是前端的 TypeScript 服务（与子代理调度器同层）？取决于现有 ChatPage 的 turn runner 架构，需 implement 阶段确认。
3. **轮询频率**：编排器检测子代理完成状态的轮询频率需要平衡实时性和资源消耗，建议 2-5 秒。
4. **worktree 生命周期管理**：编码阶段的 worktree 在审计阶段仍需保留（审计读取 diff），审计完成后才清理。需确认 `retain_worktree` 参数的行为是否符合此需求，或需要编排器额外管理 worktree 生命周期。
5. **便宜模型 tool-calling 可靠性**：编码阶段使用经济模型，其 tool-calling 能力（特别是 Agent 工具调用、文件操作）是否可靠，是上线前的前置检查项（PRD Out of Scope 已提及）。

## 9. 验收对照

| PRD Acceptance Criteria | 本设计的回应 |
|---|---|
| 流水线编码/审计阶段运行时，主线程发新消息能立即响应，不阻塞 | §3.5 并发模型：流水线与主线程完全独立；run 持久化在每个 turn 边界增量保存，跨轮可恢复 |
| 两条以上独立流水线并存，各自卡片独立更新 | §3.5 并发上限 ≤2（保守值）；§4 卡片数据从 Pipeline Ledger 独立读取 |
| 状态卡片实时反映"当前阶段+模型"，随推进变化无需手动刷新 | §4.1 卡片数据从编排器状态机 + Pipeline Ledger 读取；编排器在阶段切换时写入 Ledger |
| workspace 设置可分别为各阶段配置 provider/model，全局模型切换被取代 | §2 阶段-模型映射配置面板 + §2.3 取代全局切换 |
| 编码阶段改动在 worktree 中，apply_policy 三档行为符合定义 | §1.1 核实 worktree mode + apply_policy 三档语义为生产级实现；§2.1 阶段配置含 mode/applyPolicy/allowedOutputPaths |
| 审计拒绝时自动把问题清单回传编码阶段触发重试 | §3.4 失败/打回重试：审计拒绝 → 读 feedback 记忆 → 注入编码 prompt → 重新派发 |
| 任一改动可追溯到流水线/阶段/模型 | §6.3 追溯链：Pipeline Ledger 的 pipeline_id→stage→subagentRunId→model 链条 |
| 识别到派发之间有确认环节，或用户可显式触发 | §5 "识别+确认"模式（默认）+ 显式触发 |
