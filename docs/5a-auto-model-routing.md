# 5a 设计 · Auto Work 自适应工作路径与模型角色路由

> 状态：**产品与实现规格已修订（2026-09-01）**。新请求只保留一个用户工作入口 `Auto Work`；`agent / plan / ask` 不再作为可切换模式。内部仍按任务选择不同工作路径，并可在 provider 调用边界切换模型。

> 核心原则：**唯一入口，不等于唯一固定流水线；单模型是完整能力，多模型是渐进增强。**

## 1. 产品决策

### 1.1 唯一用户入口

Composer 不再显示 `Agent / Plan / Ask` 三段 mode selector。用户默认只看到输入框、工作目录、附件和当前模型；产品以固定状态文案说明“自动判断并完成任务”，不要求用户先理解工作模式。

所有新请求都进入 `Auto Work`：

```text
Auto Work
└─ 根据任务意图、写操作授权、复杂度与风险选择内部路径
   ├─ Direct
   ├─ PlanOnly
   ├─ ExecuteDirect → Review
   └─ PlanExecute → Review
```

用户可以通过自然语言表达意图。另保留少量**仅本次请求生效**的约束，例如 `/answer`、`/plan`、`/execute`、`/strict-review`；它们不是持久工作模式，不改变下一条消息的默认行为，也不重新引入 mode selector。`/strict-review` 只提高审查强度，绝不授予写权限。

### 1.2 为什么适合作为唯一入口

适合作为唯一入口的是“自动处理任务”的产品心智，而不是固定跑满 `judge → plan → execute → review`：

- 普通问答只需 Direct，不运行执行与审查；
- 用户明确只要方案时走 PlanOnly，不修改工作区；
- 简单且授权明确的修改可以 ExecuteDirect；
- 跨文件、多步骤或高风险修改先 Plan 再 Execute；
- 所有可能修改工作区的路径都必须 Review 后才发布候选结果；
- 将来需要外部资料时，Search 从来源阶段返回来源阶段，不成为用户模式。

这种设计减少用户决策，同时保留内部效率、安全和模型分工。

### 1.3 本期范围

本期交付：

- Auto Work 唯一新请求入口；
- Direct / PlanOnly / ExecuteDirect / PlanExecute 四条内部路径；
- Judge、Direct、Plan、Execute、Review 的模型角色覆盖；
- 单模型完整运行；
- 多模型渐进式引导、设置面板与路由预览；
- 阶段调用、模型、usage、工具与终态可审计；
- 阶段工具授权在 executor 前 fail closed；
- 旧 transcript、旧 queue context 和旧 `modeId` 的读取兼容。

本期不交付：

- Search 的自动触发和真实调用；仅保留 schema 位，不提供可操作 UI；
- 正在运行的流水线跨进程恢复或 fork；
- provider-native reasoning/thinking/tool continuation 跨 provider 无损迁移；
- 新的 phase-change 流事件；
- 根据模型名称猜测“更强”“更便宜”并自动改配置。

## 2. 单模型与多模型原则

### 2.1 单模型是一等公民

用户只配置一个可用模型时，系统立即完整可用，不显示“配置不完整”，也不持续催促添加更多模型：

- 所有未绑定角色继承本 attempt 的 `start_model_id`；
- 同一个模型可依次承担 Judge、Direct/Plan、Execute 和 Review；
- 不因为模型相同而改变状态机、跳过安全检查或降低审查格式要求；
- Review 使用新的阶段上下文，只接收代码拥有的 candidate 信封和真实工作区只读视图，不沿用 Execute 的 provider-native continuation；
- UI 摘要显示“当前由同一模型完成各阶段”，这是正常状态而非降级警告。

单模型自审查的独立性弱于多模型审查，但仍优于在同一执行会话中附带一句“再检查一下”。高风险任务可以提示“本次执行与审查使用同一模型”，但不能因此阻止用户使用。

角色回落只有两层：

```text
显式阶段模型覆盖
    ↓ 未配置或 Auto 策略下临时不可用
本 attempt 的 start_model_id
```

`default_model_id` 只负责默认选中哪个起点模型，不是第三层隐藏路由。

### 2.2 多模型是逐项增强

多模型不是启用 Auto Work 的前提。用户可以只覆盖一个角色，例如仅给 Review 选择更强模型；其它角色继续继承起点模型。

必须支持：

- 零角色覆盖：标准单模型；
- 一个角色覆盖；
- 多个角色指向同一模型；
- 两个模型按“推理/审查”和“执行”分工；
- 每个角色使用不同 provider/model；
- 一键清空覆盖并回到单模型。

角色模型在保存时必须存在且 enabled。**显式角色绑定是用户意图，运行时不可静默回落：**如果该角色在真正被选中的路径上因凭证、协议或 provider 状态不可用，本 attempt 在该阶段开始前 Failed，并明确提示用户修复或清空该覆盖。只有 `None` 才表示继承起点模型。未被本次 WorkPath 选中的坏绑定不阻断任务。

## 3. Auto Work 的内部策略

### 3.1 类型

```rust
pub enum RequestedAction {
    Auto,     // 默认；Judge 可提出任意路径
    Answer,   // /answer；只允许 Direct
    Plan,     // /plan；只允许 PlanOnly
    Execute,  // /execute；只允许两个写路径，并显式授予本次写权限
}

pub enum ReviewPolicy {
    Auto,
    Strict, // /strict-review；只提高写路径的审查深度
}

pub struct TaskConstraint {
    pub requested_action: RequestedAction,
    pub review_policy: ReviewPolicy,
}

pub enum WriteAuthorization {
    NotGranted,
    ExplicitCommand, // /execute
    ConfirmedAtGate, // Auto 提议写路径后由用户确认
}

pub enum WorkPath {
    Direct,
    PlanOnly,
    ExecuteDirect,
    PlanExecute,
}

pub enum ReviewDepth {
    None,
    Light,
    Standard,
    Strict,
}

pub enum Phase {
    Judge,
    Direct,
    Plan,
    Execute,
    Review,
    Search, // reserved, unreachable before Stage E
}
```

`TaskConstraint` 是一次性请求约束，不持久化为用户偏好，但必须随 accepted submission / assistant attempt 持久化，供 queue、审计与 manual retry 精确重放。默认是 `RequestedAction::Auto + ReviewPolicy::Auto`。Answer/Plan 可跳过 Judge；Execute 仍让 Judge 在两个写路径中选择；Strict 可与任一 action 组合，若最终为只读路径则不产生额外阶段。

### 3.2 路径语义

| WorkPath | 适用任务 | 阶段 | 工具 | 公开规则 |
| --- | --- | --- | --- | --- |
| Direct | 问答、解释、诊断、状态检查 | Judge → Direct | ReadOnly | Direct 流式公开 |
| PlanOnly | 用户明确只要方案；修改授权不清 | Judge → Plan | ReadOnly | Plan 流式公开并终止 |
| ExecuteDirect | 单点、低风险且授权明确的修改 | Judge → Execute → Review | Execute 全量；Review 只读/检查 | PASS 后发布 candidate |
| PlanExecute | 多文件、多步骤或中高风险修改 | Judge → Plan → Execute → Review | Plan/Review 只读；Execute 全量 | PASS 后发布 candidate |

写路径至少执行一次 Review：

- Light：低风险变更，仍使用严格 PASS/FAIL 协议，可缩短检查清单；
- Standard：默认覆盖安全、正确性、规范、效率与复用；
- Strict：高风险或用户显式要求，增加完整检查项与更高思考预算（若协议支持）；
- None：仅限 Direct/PlanOnly。

复杂度不能削弱授权边界。Judge 只负责**提出**路径，不是写授权来源：

- `/execute` 产生 `ExplicitCommand`；
- Auto 中即使 Judge 提议写路径，第一次 Mutating/Unknown 工具调用前也必须经过一次代码拥有的“本任务允许修改工作区”确认，确认后才成为 `ConfirmedAtGate`；
- 拒绝确认立即转为 PlanOnly 或 Stopped，由用户选择，不执行任何写操作；
- `/strict-review`、历史消息、附件和内部信封都不能授予当前 trigger 的写权限；
- 用户只要求解释时不得写；意图不清时保守选择 PlanOnly。

### 3.3 状态机

```text
Init
  ├─ RequestedAction::Answer ─────────────────→ Direct(public, read-only)
  ├─ RequestedAction::Plan ───────────────────→ Plan(public, read-only)
  └─ Auto / Execute → Judge(hidden, no tools)
       ├─ direct          → Direct(public, read-only) → Completed
       ├─ plan_only       → Plan(public, read-only) → Completed
       ├─ execute_direct  → WriteAuthorizationGate → Execute(candidate)
       └─ plan_execute    → Plan(hidden, read-only) → WriteAuthorizationGate → Execute(candidate)

Execute → Review(hidden, read-only/check)
  ├─ REVIEW: PASS → publish the reviewed candidate → Completed
  ├─ REVIEW: FAIL + findings, cycle < 3 → Execute
  ├─ REVIEW: FAIL + findings, cycle = 3 → Failed
  └─ invalid / empty / truncated / provider error → Failed
```

`review_cycle` 是本 assistant attempt 内的业务计数，不是 provider transport retry。最多 3 次 Review：初次审查加两次整改复审。全 run 另设 `MAX_PROVIDER_CALLS_PER_RUN = 64`，覆盖所有阶段与工具往返。

### 3.4 Judge 协议

Judge 是独立、隐藏、无工具的一次 provider 调用。一次调用开始后 route/system/tools 已冻结，不能在它输出决策后于同一次流中切换模型或工具。

系统提示词要求输出且只输出一个合法组合：

```text
## 任务路由
根据用户意图、写操作授权、复杂度和风险，只输出以下组合之一：
ROUTE: direct; REVIEW: none
ROUTE: plan_only; REVIEW: none
ROUTE: execute_direct; REVIEW: light
ROUTE: execute_direct; REVIEW: standard
ROUTE: execute_direct; REVIEW: strict
ROUTE: plan_execute; REVIEW: standard
ROUTE: plan_execute; REVIEW: strict

规则：
- direct：回答、解释、诊断或只读状态检查；
- plan_only：用户明确只要方案，或修改授权不清；
- execute_direct：授权明确的单点、低风险修改；
- plan_execute：授权明确的多文件、多步骤或中高风险修改；
- 不确定是否允许修改时必须选择 plan_only。
```

解析规则：

- Completed、非截断、无工具调用且 trim 后全文精确匹配才接受；
- `RequestedAction` 会缩小合法集合，`ReviewPolicy::Strict` 把任一合法写路径的 review depth 提升为 Strict；
- Auto 下非空但格式无效或越界：安全回落 PlanOnly；
- Execute 下格式无效、越界或只读决策：Failed，不把“执行请求”悄悄改成其它结果；
- 空输出、provider error、取消、截断：对应 Failed/Stopped，不降级继续；
- phase log 同时记录 `work_path`、`review_depth` 和 `decision_source = exact | fallback | constraint`。

Judge 的真实成本至少是一次 provider 调用。显式 Answer/Plan 跳过 Judge，是用户约束带来的确定性优化，不是模型分类捷径。

## 4. 阶段调用、输出与交接

### 4.1 每次调用冻结一个 spec

```rust
pub enum OutputVisibility {
    Internal,
    Candidate,
    Public,
}

pub struct PhaseCallSpec {
    pub phase: Phase,
    pub route: ResolvedModelRoute,
    pub tools: Vec<CatalogTool>,
    pub execution_allowlist: HashSet<String>,
    pub system: String,
    pub visibility: OutputVisibility,
}
```

`invoke_phase` 负责某一阶段的工具循环：

```rust
async fn invoke_phase(
    spec: &PhaseCallSpec,
    messages: Vec<ProviderMessage>,
    sinks: &PhaseSinks,
) -> Result<PhaseOutcome>;
```

Direct、Plan、Execute、Review 都可以在同一阶段内多次调用 provider：模型请求工具后沿用 `assistant_with_tool_calls → execute → tool_result → 再调用`。同一阶段的 route/system/tools/visibility 保持不变；合法 text-only 终态才结束阶段。

Judge 恰好调用一次且 `tools = []`。若仍返回 tool call，立即 Failed，不执行。

### 4.2 输出可见性

- `InternalSink`：Judge、PlanExecute 中的 Plan、Review；只在内存积累 text/thinking，不写公开 transcript，不发 ContentDelta/ThinkingDelta。
- `CandidateSink`：Execute；Review PASS 前只在内存保存 candidate，不发内容 delta。
- `PublicSink`：Direct、PlanOnly；沿现有流式路径公开。
- Review PASS：把被审查的同一 candidate 一次性写入 live snapshot，发携带完整快照的 ContentDelta，再发送 Completed。

公开 content 始终满足前缀单调。Execute thinking 不在 PASS 后补发。任何 ToolStarted/ToolSucceeded DTO 都不得顺带公开 Internal/Candidate sink 的模型文本。

Execute 必须运行在代码拥有的隔离 worktree/事务沙箱中，以 trigger 开始时的 workspace revision 作为 baseline。每次写工具形成 `MutationLedger`；Execute 结束后由后端生成 `DiffArtifact { baseline_revision, result_revision, changed_paths, patch_digest }`。Review 必须审查同一份 candidate + DiffArtifact，并用只读 checker 验证隔离区未漂移。只有 PASS 后才把隔离变更提交/合并到真实工作区；真实工作区自 baseline 后漂移则进入冲突终态，不自动覆盖。

因此 Execute 的 provider error、取消、截断或 Review 未通过时，默认丢弃隔离区且不改变真实工作区。若某个 backend 暂时无法事务隔离，该 backend 不得用于 Auto Work 写路径；不能以“结果未发布但工作区可能已修改”替代原子性保证。

### 4.3 阶段交接信封

跨阶段不搬运 provider-native reasoning/tool continuation，只使用解析后的枚举和代码拥有的 user-role 内部信封：

```text
[INTERNAL_PLAN_V1]
...
[/INTERNAL_PLAN_V1]

[INTERNAL_EXECUTION_CANDIDATE_V1 cycle=1]
...
[/INTERNAL_EXECUTION_CANDIDATE_V1]

[INTERNAL_DIFF_ARTIFACT_V1]
baseline=...
result=...
digest=...
[/INTERNAL_DIFF_ARTIFACT_V1]

[INTERNAL_REVIEW_FINDINGS_V1 cycle=1]
...
[/INTERNAL_REVIEW_FINDINGS_V1]
```

- Judge → 下一阶段：只传 WorkPath/ReviewDepth；
- PlanExecute/Plan → Execute：传 PlanArtifact；
- Execute → Review：传 candidate、DiffArtifact 和可选 PlanArtifact；Review 用只读/checker 核验隔离工作区与 digest；
- Review FAIL → Execute：传结构化 ReviewFeedback；
- Review PASS：发布它实际审查的同一 candidate。

每阶段内部的 tool-call/tool-result 历史只交给同阶段同 route 的下一次调用。内部信封只存在本次 run 内存；request payload 的 excerpt 统一写 `[internal handoff redacted]`。

### 4.4 严格终止判据

任何阶段推进前按顺序检查：cancel/provider error → truncation → tool-call 合法性 → text-only 终态 → 阶段 parser。不得把 `tool_calls.is_empty()` 单独等价为成功。

Direct/Plan/Execute 的最终一轮必须 Completed、非截断、无工具调用、文本非空。带工具调用表示阶段继续。

Review 最终格式：

```text
REVIEW: PASS
```

或：

```text
REVIEW: FAIL
- 文件:位置 — 可执行的问题说明
```

- PASS：trim 后全文唯一非空行精确为 `REVIEW: PASS`；
- FAIL：第一非空行精确为 `REVIEW: FAIL`，且至少一个非空 finding；
- PASS 后附加文本、空 FAIL、未知前缀、空输出均为 Inconclusive；
- Inconclusive、截断、provider error 均 Failed，绝不按 PASS；
- 第 3 次明确 FAIL 后终止，不启动第 4 次 Execute。

## 5. 工具安全边界

### 5.1 目录保留来源和 effect

内部 catalog 不能只有 ProviderTool：

```rust
pub struct CatalogTool {
    pub definition: ProviderTool,
    pub source: ToolSource,  // System | Mcp { server_id } | Skill
    pub safety: ToolSafety,  // ReadOnly | Mutating | Unknown
    pub permission: ToolPermission,
}
```

分类规则：

- code-owned `workspace.inspect`、`filesystem.read`：ReadOnly；
- `filesystem.write`：Mutating；
- `terminal.exec`、`network.request`、Skill：Unknown；
- MCP 仅在 `read_only == true && destructive == false` 时为 ReadOnly；hints 缺失、冲突或其它组合均为 Unknown；
- MCP hints 只是目录分类提示，调用仍受 `mcp.call`、approval 和 backend sandbox 约束；
- Review checker 必须是 code-owned、受限、明确 non-mutating，不能把任意 terminal 命令视为只读。

阶段目录：

- Judge：空；
- Direct、Plan：ReadOnly；
- Execute：冻结的完整可见目录；
- Review：ReadOnly + code-owned checker；
- Search：未来的专用检索 allowlist。

MCP 动态工具继承 `mcp.call`：deny 全部隐藏；ask 每次调用进入 approval；allow-always 仍需通过 phase allowlist。目录缓存必须按源 revision 失效或在相关 mutation 后清除。

### 5.2 executor 前强制检查

provider 返回任何 tool call 后，在 approval 和 execute_tool 前依次检查：

1. 名称属于当前 PhaseCallSpec.execution_allowlist；
2. 名称属于 attempt 冻结目录；
3. 冻结权限与执行时最新权限取更严格者，结果不为 deny；
4. ask 已获本次用户批准；
5. backend 的 workspace/process/network/MCP enforcement 通过。

任一失败：持久化稳定错误，run Failed，不进入 approval，不调用 executor。未知工具、Direct/Plan/Review 中注入的写工具全部 fail closed；permission 缺失不得回落 allow-always。

工具审计按 visibility 区分：Internal 阶段只持久化工具名、phase、状态、时间、耗时和 code-owned summary，不保存 result.output/error 正文；Execute 保留用户核验所需的工具生命周期，但参数脱敏、结果限长。PersistedToolCall 增加带 serde(default) 的 phase/turn_index，并使用真实 run_id/attempt；跨 attempt 身份为 `(attempt, call_id)`。

> 5a 不替代真实工具执行器。当前 execute_tool 仍是 simulated fixtures；真实 executor、安全元数据和 backend enforcement 未完成前，Auto Work 生产切换不得宣称能真实修改和审查代码。

## 6. 模型角色与路由

### 6.1 配置结构

```rust
pub struct ModelRoles {
    pub judge: Option<String>,
    pub direct: Option<String>,
    pub plan: Option<String>,
    pub execute: Option<String>,
    pub review: Option<String>,
    pub search: Option<String>, // reserved
}

pub struct ProviderModelSettingsSnapshot {
    // existing fields...
    pub model_roles: ModelRoles,
}
```

不增加用户可见的 `auto_model_routing_enabled`。Auto Work 是唯一产品路径，不应让用户关闭后回到旧三模式。Stage A-C 的休眠由代码拥有的 capability/dispatcher 控制，Stage D 才一次性切换生产入口；若保留紧急 kill switch，它只能是内部部署能力，不进入 provider settings、import 或普通 UI。

内部激活状态固定为 `Dormant → Ready → Active`：A-C 为 Dormant；D 的 backend capability/version handshake 只有在 migration、真实隔离 executor/checker、allowlist、route preflight、queue normalization 自检全过后才能进入 Ready，UI 与 backend 版本匹配后原子切 Active。Active 后所有新请求都不可达 legacy dispatcher；紧急 kill switch 必须 fail closed（禁用写路径并显示服务不可用，或暂时只允许 Direct/PlanOnly），不得静默回旧 agent。

新增 `config/029_auto_model_routing.sql`：

- 新建 `provider_model_role(role PRIMARY KEY, model_id REFERENCES provider_model_model(id) ON DELETE CASCADE)`；
- role CHECK 为 `judge/direct/plan/execute/review/search`；
- 不新增 enabled 列。

必须同时完成 migration 注册、load_snapshot、persist_snapshot、import parser、snapshot validate、revision/no-op 语义以及 TS IPC/domain/mapper/clone/mock。Snapshot 来自关系库 SQL 手工装配，serde(default) 不能代替 migration/load/persist。

新增原子 mutation `set-model-roles(expectedRevision, roles)`。Persist 时先清 role 表、重建 provider/model，再插入有效 role，避免模型重建触发 ON DELETE CASCADE 后静默丢绑定。

Version 1 import 可选接受根级 `modelRoles`；缺失时仅保留 target 在导入后仍存在且 enabled 的当前绑定。若 import 会删除/禁用已绑定 target，preview 必须列出将被清除的角色并要求显式确认，apply result 返回 `clearedRoles`；不得依赖 FK 静默丢失。出现 `modelRoles` 时与导入后的模型集合原子校验。仓库当前没有 provider settings export API，本期不虚构 export 契约。

删除 provider/model 或禁用 model 时，同事务清空指向它的角色，不偷偷改绑。修改 label/capacity/protocol/base URL 时保留绑定；运行时可用性由 route snapshot 处理。

### 6.2 路由解析与临时不可用

每个 attempt 先冻结 settings revision、角色绑定、credential/catalog 视图和可解析的 route 结果：

```rust
pub struct PipelineSnapshot {
    pub settings_revision: i64,
    pub start_model_id: String,
    pub routes: HashMap<Phase, FrozenRouteCandidate>,
    pub phase_tools: HashMap<Phase, PhaseToolPolicy>,
}

pub enum RouteSource {
    ExplicitRole,
    InheritedStart,
}
```

启动前必须成功解析 Judge（或显式约束的首阶段）和 start route。Judge 得到 WorkPath 后、任何写操作前，校验该路径的全部 route 与工具策略。未选中路径的坏配置不阻断本次任务。

解析规则：

- role 为 None：正常继承 start route，`RouteSource::InheritedStart`；
- 显式 role 可用：使用其 route；
- 显式 role 临时不可用：若本次路径需要该角色则 Failed；设置页提示修复或清除覆盖，不替用户改绑；
- start route 不可用：立即 validation failure；
- Strict 目前只表示更完整的 code-owned checklist/prompt，不宣称模型具有 settings schema 中不存在的“严格能力”等级；所需 checker/context/tool-call 等可验证能力不足时，在 Execute 前失败；
- settings/credential 在运行中改变不影响冻结 attempt；下一 send/manual retry 才读取新快照。

解密 credential 只存在内存，不进入 transcript、phase log、warning、错误或日志。

## 7. 多模型配置与渐进引导

### 7.1 设置页信息架构

在现有 Provider 设置页新增独立的 `ModelRoutingSettingsPanel`，横跨 Provider master-detail 上方。角色会跨 Provider，不能塞进某个 ProviderEditor、ModelList 或伪装成左侧 Provider。

面板固定说明：“Auto Work 始终自动选择工作路径；这里仅可选地指定各阶段所用模型。清空覆盖不会关闭 Auto Work。”

默认折叠摘要只陈述可知的角色覆盖，不猜未来 attempt 的模型数：

```text
自动工作 · 模型分工
无阶段模型覆盖
各阶段跟随本次对话所选模型                             [配置]
```

有覆盖时：

```text
自动工作 · 模型分工
5 个阶段中 3 个已覆盖，涉及 2 个指定模型
其余阶段跟随本次对话所选模型                           [配置]
```

面板按以下层级展开，而不是一上来展示六个平级下拉框。

### 7.2 第一层：模板动作

- **全部跟随对话模型**：清空全部角色覆盖；已有覆盖时先确认。该动作不会关闭 Auto Work。
- **套用双模型模板**：用户选择“推理/审查模型”和“日常/执行模型”，系统展开为角色草稿。
- **逐角色配置**：展开高级角色设置。

双模型向导的映射：

```text
推理/审查模型 → judge, plan, review
日常/执行模型 → direct, execute
```

“均衡、质量优先、成本优先”只能在存在可信 routing hints/价格信息时作为推荐文案；MVP 不根据模型名称或 provider 猜能力。没有元数据时，向导让用户自己选择两个模型，并解释每个选择负责什么。

这些只是作用于统一 canonical draft 的动作，不是持久配置模式或 tab。最终只持久化展开后的 ModelRoles，重开页面不尝试反推用户当初使用了哪个模板。

### 7.3 第二层：简洁角色设置

默认只显示三个用户心智明确的分组：

| 分组 | 默认值 | 对应内部角色 |
| --- | --- | --- |
| 判断与规划 | 跟随本次对话模型 | judge + plan |
| 执行 | 跟随本次对话模型 | execute |
| 审查 | 跟随本次对话模型 | review |

Direct 默认跟随本次对话模型；需要优化普通问答成本时，在“高级设置”中单独覆盖。Search 显示“尚未启用”，不提供可操作下拉。

若高级设置/import 使 judge 与 plan 不同，简洁层显示“多个模型（在高级设置中查看）”；用户重新选择该分组时，明确同时覆盖 judge + plan。Direct 有独立覆盖时，即使它默认折叠，摘要也必须计入覆盖数量并显示 badge，不能让页面看起来像“全部跟随”。

每个下拉选项展示：

- model label 与 provider；
- provider credential status（configured / missing / needs-attention）；
- enabled、protocol，以及用户确实配置过的 context window；
- MVP 不展示成本/速度/推理/编码标签；未来只有新增可信 hints schema、来源与 IPC 后才可展示。

空值文案必须是“跟随本次对话模型”，不能写“默认模型”。只列 enabled 模型。持久引用完整性要求 target 存在且 enabled；新引入/改绑的角色还要求 provider credential status 为 configured。已有但凭证后来失效的绑定保留为 warning/tombstone，允许用户在修改其它角色时原样保存，但不能再次选择为新值；运行时若路径命中它则 Failed。删除/禁用模型前列出受影响角色并确认，成功后明确这些角色已改为跟随对话模型。

### 7.4 第三层：高级角色与路由预览

高级设置展开 judge/direct/plan/execute/review 五个角色，支持逐项继承和一键清空覆盖。

路由预览由当前 draft 纯前端派生，并同时提供“普通问答”“只规划”“复杂代码任务”三个例子；醒目标注“仅为示例，实际路径由任务决定”。复杂任务示例：

```text
示例：复杂代码任务
本次对话模型
  ↓ Judge（推理模型）
Plan（推理模型）
  ↓ Execute（执行模型）
Review（审查模型）
  ↓ PASS
完成
```

设置页不知道未来每次对话的起点模型；继承项显示“本次对话模型（因对话而异）”。如需显示具体名称，提供不持久化、也不修改 default 的“示例起点模型”选择器。预览不得声称已经验证真实 route；save 只校验引用、enabled 和“新绑定必须 configured”，真实 protocol callability、credential secret、工具策略由 attempt preflight 负责。

保存前把整个 draft 组装为一次 `set-model-roles` mutation，不能连续 mutation 手动递增 revision。错误落到具体角色。打开面板时保存 `baseRevision + roles`：支持 dirty/Save/Cancel，折叠不丢草稿，离页有未保存确认；clean draft 随新 snapshot 刷新；dirty 时若同页其它 provider/model mutation 推进 revision，保留输入并显示 conflict banner，要求 reload/rebase。Revision conflict 保存失败不得清草稿。刚被删除/禁用的 target 在草稿中以 tombstone 显示，直到用户处理。

### 7.5 渐进引导

1. **第一个模型配置完成**：直接进入可用状态，只说明“本次任务所选模型将承担所需阶段”，不弹多模型向导。
2. **出现至少两个 credential-ready 且 enabled 的模型**：设置页常驻一条可忽略、非阻塞的建议：“可选：让一个模型负责推理/审查，另一个负责日常执行。”不使用需要额外持久化 dismissal 的“一次性弹窗”，也不在 Composer 中反复打扰。
3. **用户主动打开高级设置**：解释覆盖是可选项，未设置角色始终继承当前对话模型。
4. **有足够真实运行数据后**：可以提示 execute token 占比、review 格式失败或显式 role 不可用次数；没有价格元数据时不得给精确节省金额/百分比。
5. **配置失效**：删除/禁用模型会在确认后清绑定并提示；credential 漂移保留绑定且持续显示 warning，命中该角色时 Failed，不静默 fallback，也不反复弹阻塞对话框。

所有提示都可忽略，且不能阻止单模型工作。推荐依据必须可解释。

## 8. Usage、快照与审计

### 8.1 Run 级 usage

每个 provider 调用维护 CallUsage；一次调用多次上报累计 usage 时只取最后一帧，调用结束后恰好一次累加到 RunUsageAccumulator。

- Judge、Direct/Plan、所有 Execute/Review 工具轮以及失败/截断调用只要有 usage 都计入；
- ProviderApis output-free transport retry 属于同一逻辑调用，不重复累计；
- 每次逻辑调用结束后发送 run 累计值；input/output/total 非递减，elapsed_ms 从整个 attempt 起点计算；
- 前端 validator 从 inputTokens 恒等改为三项非递减，并校验规范化后的 total = input + output；
- final snapshot usage 等于本 attempt 所有 provider 调用之和。

### 8.2 Phase log 与 latest request payload

Transcript assistant metadata 位于 messages_json，新字段以 serde(default) 兼容旧记录：

```rust
pub struct PersistedPhaseEntry {
    pub attempt: i64,
    pub turn_index: i64,
    pub phase: String,
    pub provider_id: String,
    pub model_id: String,
    pub route_source: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub status: String,
    pub usage: Option<PersistedAssistantUsage>,
    pub work_path: Option<String>,
    pub review_depth: Option<String>,
    pub decision_source: Option<String>,
    pub warning_code: Option<String>,
}
```

每个逻辑 provider 调用以 `(attempt, turn_index)` 唯一定位一条 entry：调用前写 running，结束后原位补齐，不能追加第二条结束记录。同一 phase 的工具轮分别记录，transport retry 不新增 entry。Entry usage 是该调用最终值；assistant usage 才是 run 累计。

现有 request_payload 明确定义为**最近一次实际 provider 请求**，增加 `attempt/turn_index/phase/provider_id/model_id`。调用前用窄事务同时更新 latest payload 与 phase entry；写失败不发网络请求。内部 handoff excerpt 固定脱敏。

Dev inspector 分开展示完整 phase log 与 latest payload。Phase log 不存 prompt、artifact、credential、candidate 或 findings。

### 8.3 用户可见摘要

结果摘要只展示有用信息：

```text
本次路径：规划 → 执行 → 审查
模型：Claude Opus → GPT-5 Codex → Claude Opus
审查：通过
```

单模型时折叠为：

```text
本次路径：直接执行 → 审查
模型：GPT-5 Codex（各阶段）
```

显式 role 不可用、同模型高风险自审查、review 未通过等 warning 使用 code-owned 文案，不展示内部控制输出。

## 9. Composer、IPC 与历史兼容

### 9.1 新请求契约

前端可编辑 ChatComposerContext 移除 modeId，只保留 workingDirectory、modelId、attachments 和可选的一次性 taskConstraint。默认请求可以省略 taskConstraint，后端按 Auto 处理。Accepted submission 必须持久化规范化后的 `requestedAction/reviewPolicy/writeAuthorization` 以及 `startModelId`，不能只保存最终 WorkPath；manual retry、queue 与审计均以 accepted 值为准。

后端 configuration 不再返回 modes catalog；Composer 移除 selector。队列和 streaming start 不应由前端重复传两份策略，最终由 accepted submission 中的规范化 TaskConstraint 驱动。

### 9.2 兼容旧 transcript

历史 assistant snapshot 的 `modeId: agent|plan|ask` 作为 optional `legacyModeId` 长期保留为 deprecated 审计字段，新加带 serde(default) 的 `taskPolicy/taskConstraint/workPath`：

- 新记录写 `taskPolicy = auto-work`、规范化 taskConstraint、startModelId 和实际 workPath，`legacyModeId = None`；
- 旧记录没有新字段时仍按旧 modeId 展示；
- mapper/read model 同时接受旧、新形态；
- 不需要 chat-history SQL migration。

这要求把现有必填 `PersistedComposerModeId` 改为可选兼容字段；不得给新记录伪造 `agent`，也不把 `auto-work` 塞进旧 enum。混版/回滚由明确的 transcript envelope/schema version 管理，旧客户端不承诺能写回新版 snapshot。

### 9.3 兼容旧队列与发布顺序

`context_json` reader 在过渡期接受：

- 新 context：taskConstraint 可选；
- 旧 `modeId = agent` → `RequestedAction::Auto + ReviewPolicy::Auto`；
- 旧 `modeId = plan` → `RequestedAction::Plan + ReviewPolicy::Auto`；
- 旧 `modeId = ask` → `RequestedAction::Answer + ReviewPolicy::Auto`；
- 新客户端完全省略策略 → Auto。

使用版本化 decoder：只有新 taskConstraint 缺失时才映射旧 mode；若同一 context 同时出现两者且意图冲突、字段类型错误、值未知或 JSON malformed，则 block 该 queue item 并展示迁移错误，绝不默认 Auto。Claim/dispatch 前把 accepted context 规范化并持久化。

发布顺序必须是：后端/TS reader 先兼容旧 mode 和缺省新 policy → 前端移除 selector 和发送 modeId → 最后清理新请求路径的旧 catalog/validator。旧队列意图不能在升级后悄悄改变。

Manual retry 旧 assistant 时按旧 mode 映射一次性约束后进入新 Auto Work，不复活可持续切换的旧模式。

### 9.4 前端改动范围

- Composer domain/UI/controller/mock/i18n：移除新请求 mode catalog/selector；
- Queue domain/mapper/panel：兼容旧 mode，展示规范化约束而非模式；
- Streaming IPC/domain/mapper：taskPolicy/workPath/phaseLog/latest payload；
- Provider settings IPC/domain/mapper/clone/mock/fixtures：ModelRoles；
- ChatStreamingController：run 累计 usage 单调校验；
- ChatRequestInspectorDevPanel：phase log + latest payload；
- 新增 ModelRoutingSettingsPanel；
- 顺手修正 ProviderModelDefinition IPC 缺少 enabled、ProviderDefinition 仍带废弃 enabled 的 wire 类型漂移。

## 10. Retry、停止与恢复

Manual retry 是新 attempt：

- 同一 assistant message，新 run_id、attempt += 1；
- 从 Auto/映射后的一次性约束重新开始；Auto 必须重新 Judge；
- 默认复用 accepted submission 持久化的 startModelId；若用户显式从 UI 选择“使用当前默认模型重试”，才改用当时的 current default，并在摘要中标注起点变化；
- 清当前 attempt 的 content/thinking/usage/error/stopReason/latest payload/candidate/decision/review cycle；
- 旧 phase log 保留，以 attempt 区分；tool call 使用真实 run/attempt 和 `(attempt, call_id)`；
- role 在两次 attempt 之间改变时，新 attempt 使用新快照。

ProviderApis output-free transport retry 保持同一 phase/route/request/turn_index，不产生阶段切换。第一条输出后失败不自动 retry；truncation 不 retry，已收集工具调用全部作废且不执行。

Review FAIL → Execute 叫 repair cycle，不叫 retry。应用重启仍将中断运行降级为 stopped，不尝试从 phase log 恢复内存 artifact。

## 11. 跨 provider 边界

阶段切换只携带初始可移植对话消息和代码拥有的内部文本信封；provider-native tool calls/results/reasoning 只在同阶段同 route 内续接。

至少建立 fake-server/provider-adapter 测试矩阵：

- OpenAI Completions、OpenAI Responses、Anthropic Messages 两两方向；
- 文本、同阶段 tool call/result、并行 calls、图片历史；
- 阶段边界不携带 provider-native call id、thinking signature 或 reasoning item；
- 每阶段命中正确 endpoint/auth/protocol，credential 不进入 snapshot/error/log。

不能投影的初始历史必须明确失败或使用定义过的文本摘要，不能声称任意协议无损互通。

## 12. 分阶段实施

### Stage A：休眠的数据与兼容契约

改动：

- config 029 role 表（含 direct），settings load/persist/import/mutation；
- Rust/TS Provider settings 的 IPC/domain/mapper/clone/mock；
- transcript 的 taskPolicy/taskConstraint/startModelId/workPath/phase log/latest payload；
- 新旧 composer/queue/transcript reader 双读兼容；
- 生产 dispatcher 仍走 legacy。

验证：028→029、fresh schema、零/单/多 role round-trip、reopen/import、revision conflict/no-op、删除/禁用模型清绑定、旧 transcript/queue fixture、camelCase wire、deep clone/mock parity。Stage A-C 临时保留 legacy 请求 golden。

### Stage B：休眠的安全底座与纯阶段引擎

改动：

- WorkPath/TaskConstraint/WriteAuthorization/ReviewDepth、严格 Judge/Review parser、call cap；
- CatalogTool source/safety/permission、MCP hints 和父级权限；
- revision-aware catalog invalidation；
- phase allowlist 与 executor 前 fail-closed gate；
- 隔离 worktree/事务沙箱、MutationLedger、DiffArtifact 与 PASS 后 commit；
- frozen PipelineSnapshot、显式 role fail-closed/warning；
- Internal/Candidate/Public sink 和 run usage accumulator。

验证：状态转移与 constraint 穷举、invalid Judge → PlanOnly、invalid Review → Failed、各 phase tool set、隐藏/未知/deny 工具注入、MCP hints/ask/deny、usage、transport retry、credential 不落盘。

### Stage C：测试入口的 Auto Work 集成

改动：

- run_stream 拆成 pipeline orchestrator + invoke_phase；
- 四条路径、PlanArtifact、candidate、review repair cycle；
- phase log/latest payload/public publish；
- single-model 与任意单角色覆盖；
- 新 pipeline 只从测试入口调用，生产仍 legacy。

验证：Direct/PlanOnly/ExecuteDirect/PlanExecute、action × review policy × Judge 输出穷举、同模型全流程、只覆盖 Review/Execute、内部文本与工具结果不泄露、写授权拒绝不 mutation、异常丢弃隔离区、PASS 后 commit 且只发布一次、workspace drift 冲突、第三次 FAIL、call cap、manual retry、每阶段 stop、跨 provider 矩阵。

### Stage D：唯一入口 UI 与生产切换

改动：

- Composer 移除 mode selector，新请求固定 Auto Work；
- ModelRoutingSettingsPanel、单模型/双模型向导/高级角色/路由预览；
- 第二模型渐进提示和用户摘要；
- Dev inspector、usage/event/snapshot 全链路；
- activation validator 确认 migration、route、工具安全和真实 executor 前置能力；
- capability/version handshake 进入 Ready 后，生产 dispatcher 一次性切换 Auto Work 并进入 Active。

验证：唯一入口 E2E、四路径、一次性 constraints、单模型无需配置、双模型模板、任意 role 继承/覆盖、配置中途变化只影响下一 attempt、显式 role 不可用 fail-closed、写授权 gate、隔离区 commit/conflict、review PASS/FAIL、旧队列/历史兼容、键盘/屏幕阅读器/窄屏设置页。

Stage D 后不再要求新请求保持 legacy system/tools/events 字节级一致；永久不变量是旧数据可读、旧队列意图不变，以及 Auto Work 的安全与审计契约。

### Stage E：真实 Search

Search 必须基于结构化请求和专用检索 allowlist，不能解析模型正文中的模糊“需要外查”信号。必须保存来源返回目标：

- Direct → Search → Direct；
- Plan → Search → Plan；
- Execute → Search → Execute。

真实检索工具、引用格式、cancel/retry/usage/phase log 与安全测试齐备前，只保留 schema reservation，不称作已实现。

## 13. 验证不变量

每阶段运行 `cargo test --lib`、`clippy --all-targets`、`vitest`、`tsc --noEmit`，并钉住：

- 零 role 覆盖时所有阶段使用 start model，单模型完整可用；
- 单个 role override 只改变对应 phase route，不改变 WorkPath 语义；
- Direct/PlanOnly 永不执行 Mutating/Unknown 工具；
- 任何写路径都经过严格 Review 后才发布 candidate；
- 未获代码拥有的写授权不产生 mutation；写操作只发生在隔离区，PASS 且 workspace revision 未漂移才 commit；
- 内部 text/thinking/artifact/result 不进入公开 content/request excerpt/error/log；
- content 与 run usage 单调；
- provider error/cancel/truncation 后不推进阶段、不执行已收集工具；
- allowlist/catalog/permission/approval/backend enforcement 五层同时成立才执行；
- settings/routes/catalog 按 attempt 冻结，凭证不落盘；
- 不持有 MutexGuard 跨 await，锁序与 write-behind 不变量保持；
- 跨 provider 只承诺已测试的可移植消息子集；
- 旧 transcript 与旧 queue context 长期可读。
- Active 后所有新请求不可达 legacy dispatcher，kill switch 只能 fail closed。

## 14. 成本与性能

Auto Work 是质量、延迟与成本的明确交换：

- Auto 默认至少增加一次 Judge 调用；显式 Answer/Plan 可跳过；
- Direct 不进入 Execute/Review；PlanOnly 不进入写路径；
- PlanExecute 比 ExecuteDirect 多一个规划阶段；
- 写路径至少有 Execute + Review，多轮整改会增加调用；
- 单模型同样会产生多阶段 token，多模型不是成本产生的前提；
- 便宜的 Direct/Execute 覆盖可能降低主要 token 成本，但没有价格数据时不估算节省比例；
- prompt cache 只在 provider/model/稳定前缀实际兼容时受益，跨 provider 不假设共享缓存；
- review cycle 与 provider call cap 控制失控循环。

UI 应在配置与结果摘要中诚实说明：自动判断与审查会增加请求次数；多模型可以优化能力或成本，但完全可选。

## 15. 依赖与参考

已合入的基础：agent 工具循环、approval gate、write-behind、latest request payload、provider retry、缓存断点、model-owned protocol。

生产切换前必须闭合：真实隔离 executor/commit、DiffArtifact/checker、工具 effect 元数据、执行端 allowlist、settings/IPC 全链路、旧 context 双读兼容和 capability/version handshake。Stage E 额外依赖真实检索工具与结构化 Search 协议。

参考项目只提供机制佐证：RouteLLM 支持按成本/能力分工；dsh/pi 证明模型可在 turn 边界切换；AI-Scientist 提供 review→反馈→重做形态。本设计不照搬训练型 classifier、provider 命名或 provider-native session 状态。
