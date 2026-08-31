# 5a 设计 · mode → 自动模型路由

> 本文是第 5 项延后子项 5a(mode → 自动模型路由)的独立设计稿。**决策已定稿(2026-08-31)**,实现按「实现规格」的 Stage A-E 分批落地,每阶段独立提交 + 独立验证。决策基于已合入 master 的 items 1-7(agent 循环、approval gate、write-behind、7a per-turn payload、6.1 缓存断点)。

> 2026-08-30:5a 从第 5 项单领延后。这本质是「自动换模型路由」,不是「mode 生效」,牵动 request 面 / 循环结构 / 快照持久化,一旦定错返工很大。先做 5b / 5c,再回来定架构。

**用户愿景(2026-08-30,原话要点):**

> 「当时设置 mode 就是为了:用户一次对话过程中,能在不同阶段调用不同模型来操作。比如用户发消息贴了一段报错内容让我修 bug,模型先判断任务复杂程度,决定直接修复还是先规划;规划阶段不改代码,同时用顶尖模型保证规划整体质量;执行阶段换成执行力强、编码能力强又便宜好用的模型——照着文档修复,不需要太强模型也能完成;代码完成后是审查阶段,用重视安全、代码规范、代码效率及复用情况的模型检验审查,没问题才结束;需要在线查资料时用专精查询的模型保证资料真实性。这些流程切换对用户无感,全部自动完成切换。」

## 决策定稿(2026-08-31,基于已合入 master 的 items 1-7)

**5a-1 定位:不是「mode 生效」,是把现有 agent 循环升级为「分阶段自动换模型」。** mode 语义保留为「路由策略选择」;`ProviderRequest.mode` 的 dead 字段(`#[allow(dead_code)]`)的消费者就是阶段引擎 —— 它从「硬编码 `"agent"`(`store.rs:2476`)」变成阶段路由的输入。

**5a-2 阶段模型。** judge → plan → execute → review,search 穿插。阶段 = 一次(或一段)模型调用,阶段边界 = 现有 agent 循环的 turn 边界(store.rs:940 `run_stream`)。

| 阶段 | 职责 | 工具 | 模型角色 | 触发 / 退出 |
| --- | --- | --- | --- | --- |
| judge | 判复杂度,输出 `DECISION: plan\|direct` | 无 | 用户选的模型(流水线起点) | 第一轮;**不单独成调用** |
| plan | 出整体方案,不改代码 | 只读(fs.read 等) | plan | judge 判 plan 后;产出方案文本即退 |
| execute | 照方案 / 直接修 | 全量 | execute | plan 后或 judge 判 direct 后;text-only turn 退 |
| review | 安全 / 规范 / 效率 / 复用审查 | 只读 + 检查 | review | execute 退后;判定通过即终 |
| search | 在线查证,保证真实性 | 检索类 | search | 执行中检出「需外查」信号;结果并入后回 execute |

**5a-3 judge 并入第一轮,不单独加调用(性能优先)。** 第一轮在用户选的模型上带 judge 系统提示词,要求先输出结构化 `DECISION:`;判 direct 当场进入 execute,判 plan 切 plan 模型。比「judge 独立调用 + 再执行」省一次调用、零额外 token。

**5a-4 模型选择:role → model_id 映射,缺省回落 default。** settings 新增 `model_roles`(judge / plan / execute / review / search → model_id),`#[serde(default)]` 兼容老配置。**未配置 = 全部回落 `default_model_id` = 今天的行为** —— 这是渐进落地的锚:5a 上线但用户不配置时,行为与现状逐字节一致。

**5a-5 mode_id 语义保留,前端零改动。** 「agent」= 全阶段流水线;「plan」= 只跑 plan(只读);「ask」= 直答(无工具)。mode 标签、事件契约(`thinkingDelta → thinking` 等)全部不动,阶段切换只产生现有事件 kind。

**5a-6 审查失败:反馈回路,上限 3 轮。** review 输出问题清单 → 作为 user 消息重喂 → 回 execute;review_rounds 达 3 则终止,在助手消息的 error 位标注「审查未通过已达上限」,不抛新事件、不静默。

**5a-7 快照:model_id 记流水线起点,phase_log 记全程。** `snapshot.model_id` 保持「用户选的模型」(与现有 UI 一致);新增 `phase_log: Vec<{ phase, model_id }>`(`serde(default)`,7c 用户视图可标注「plan→execute 双模型」);7a 的 per-turn `request_payload`(store.rs:1261)加 `phase` 字段,7b dev 面板展示阶段切换。

---

## 参考项目调研(2026-08-31)

> 网络检索在本环境受限(WebSearch 空结果、WebFetch 域校验失败),改为两条本地通路:**dsh 全仓源码扫描**(Explore agent)+ **`curl` 直达 GitHub 抓知名项目 README**(HTTP 200,均到达)。以下全部是源码 / README 原文证据,无转述。

### a. dsh 本地源码(`E:\deepseek-harness\packages\`)—— 5 个主题

| 主题 | dsh 现状 | 证据(file:line) | 可借鉴 / 不借鉴 |
| --- | --- | --- | --- |
| 1. 每调用解析模型 | **有完整实现**:每个 step 重新解析模型选择;换模型可持久化(header 基线)、并发安全(快照语义) | `agent-loop/src/agent.ts:426-514` `buildRequest()` + `agent/request` waterfall(`runtime-types.ts:244`);`agent/src/model-selection.ts:10-75` `installModelSelection()` | **借**:阶段换模型 = 在 turn 边界改 config,消息上下文天然连续(dsh 靠 session 日志,我们靠 `Messages` 累积) |
| 2. judge / 决策模式 | **不存在**。全仓无 judge / triage / complexity 命中;最接近的是 plan-mode 的 `exit_plan_mode` 工具 | `plan/plan-mode/src/index.ts:342-430` | **借形态**:「决策以结构化输出返回 + 失败即反馈文本」(`exit_plan_mode` 返回 `{approved}`;拒绝时错误消息携带 `their feedback: ...`,模型据此重做) |
| 3. phase 切换 | plan mode **完整存在但只切提示词,不换模型**:状态用 log-only 事件 + fold 折叠,进入/退出在 pre-step 边界注入 narration 用户消息 | `plan/plan-mode/src/index.ts:129-138, 223-251, 440-482` | **借状态机**:事件折叠 + step 边界应用 + 阶段通知作为用户消息注入(纯事件溯源,resume 自动恢复) |
| 4. 按阶段过滤工具 | 有通用 per-scope 过滤原语,**没有**「plan 只读 / execute 全量」绑定;README 明说「Mode transitions do not change the tool catalog」 | `core/tools/src/index.ts:680-685` `ToolRestriction{allow,deny}`、`:1071-1098` `tools.restrict`;`plan/plan-mode/README.md:90` | **借 API**:`allow/deny + scoped 豁免 + disposer 撤销`;**绑定层(阶段→工具集)我们不抄 dsh(它不做),自建** |
| 5. 审查回路 | **只有用户审查**(`exit_plan_mode` 由用户在 GUI 裁决),没有「另一模型/阶段审查」;请求重试是独立机制 | `plan/plan-mode/src/index.ts:358-418`;`core/agent/src/runtime-types.ts:246-260` `agent/request-error` | **借**:review 阶段站在 `exit_plan_mode` 的「审查→反馈文本→重做」形态上扩成模型审查 |

### b. 外部公开项目(README 原文)

| 项目 | 核心机制 | 对我们的意义 |
| --- | --- | --- |
| **RouteLLM**(lm-sys, arxiv 2406.18665) | 强/弱**模型对** + 成本阈值路由,最高**省 85% 成本、保持 95% 质量**;`model="router-mf-0.11593"` 方式接入 | **借立场**:成本动机同构 —— execute=便宜(主要 token 消耗地)、plan/review=强;**不借 classifier**:桌面单用户没有训练集,阈值不可校准,我们用显式「阶段→模型」映射 |
| **pi**(earendil-works, `packages/agent`) | 底层 `prepareNextTurn` → `AgentLoopTurnUpdate { model, thinkingLevel }` 钩子,在**每 turn 结束、下轮开始前**原子替换模型(agent-loop.ts:177)——「轮间无缝换模型」的机制级证据;但 pi 自身只拿它做 compaction 刷新 context/tools/systemPrompt(agent-session.ts:564),**没有按阶段路由**;`scoped-models` 是配置层 minimatch glob(model-resolver.ts:276-380),`radius` provider 只有占位常量(radius.ts) | **借机制不借空位**:轮间换模型不破坏消息连续性、无需重建会话,正是 §7「route 循环内移」的同构佐证;阶段状态机(judge→plan→execute→review)就是填进这个钩子位置的策略层。pi 的 `thinkingLevel` 一并替换提示「PhaseRoute 可加思考预算位(plan/review 高思考、execute 低)」——**未来扩展**;我们当前请求面无 thinking 输入预算字段(只有输出侧 `ThinkingDelta`),故不进本期 Stage |
| **aisuite**(andrewyng) | 一层统一 Chat Completions API,`provider:model` 命名路由(`openai:gpt-4o`) | **不借 `provider:model` 命名**:我们的 `model_id` 全局唯一(route 已携 provider),加前缀反而双源 |
| **LiteLLM**(BerriAI) | Gateway 的 Router:`retry/fallback/load-balancing/cooldown`(智能重试) | **不重复**:item 4 已有「超时 + 输出前重试 + 退避」;它的 load-balance/spend 是 proxy 层,我们是应用内,超出范围 |
| **AI-Scientist**(SakanaAI) | 科学发现流水线:idea → experiment → **review(独立角色审查)→ improve 多轮** | **借 review 回路**:独立审查 + 失败反馈重做 + 多轮上限,正是 5a-6 的形态 |
| **MLC-LLM**(mlc-ai) | LLM 编译器 / 部署引擎 | 不相关,不借 |

### c. 提炼的三条借鉴

1. **「弱-强对」成本立场**(RouteLLM):省成本来自把「主要 token 消耗地」降级 —— 5a 的 execute 用便宜模型就是同一结构。
2. **「决策即结构化前缀输出 + 失败反馈重做」**(dsh `exit_plan_mode` + AI-Scientist review):judge / review 都输出固定前缀(`DECISION:` / `REVIEW: PASS|FAIL`),FAIL 时问题清单作为 user 消息重喂 —— 形态统一,解析简单、降级明确。
3. **「每 step 可换模型 + 事件折叠状态机」**(dsh `agent/request` waterfall + `plan/mode` 事件):阶段状态用可折叠的纯数据结构(不藏进程状态),resume / fork 自动恢复。

---

## 实现规格(逐小点细化,落地到文件 / 签名 / 提示词原文 / 测试名)

### 0. 新增文件与命名

- `src-tauri/src/services/chat_streaming/phases.rs`(新):阶段机核心,纯函数无 IO。
  ```rust
  pub enum Phase { Judge, Plan, Execute, Review, Search }

  /// 一轮「阶段 → 模型 route」的解析结果(含该阶段的工具集)。
  pub struct PhaseRoute {
      pub phase: Phase,
      pub route: ResolvedModelRoute,      // provider_api::mod.rs:313
      pub tool_ids: Vec<String>,           // 本阶段模型可见的工具(plan 禁写)
  }

  /// judge 输出解析:`DECISION: plan|direct`;无匹配默认 Execute(降级)。
  pub fn parse_decision(text: &str) -> (Phase, String);
  /// review 输出解析:`REVIEW: PASS` / `REVIEW: FAIL`(+问题清单)。
  pub fn parse_review(text: &str) -> ReviewVerdict;   // enum { Pass, Fail(String) }
  ```
- `src-tauri/src/services/chat_streaming/mod.rs`:导出 `phases`。
- `src-tauri/src/services/chat_streaming/store.rs`:`build_request_messages`(2362)、`build_system_prompt`(2775)、`run_stream`(940)三处接线(见下)。

### 1. 阶段机(5a-2 细化)—— 状态转移表 + turn 边界

状态机在 **turn 结束**时推进(不打断模型调用),状态是 `run_stream` 内一个 `Phase` 局部变量 + `phase_log: Vec<PersistedPhaseEntry>`,**全程无跨 await 的 MutexGuard**:

```text
Init ──mode=agent──▶ Judge ──DECISION: plan──▶ Plan ──产方案──▶ Execute
                     └─DECISION: direct──▶ Execute ◀────────────┘
Execute ──text-only turn──▶ Review ──REVIEW: PASS──▶ End
                              └──REVIEW: FAIL──▶ Execute  (review_rounds += 1;
                                                      findings 作为 user 消息重喂)
Execute/Plan ──检出「需外查」信号──▶ Search ──结果并入──▶ Execute   (Stage E 占位)
```

- **turn 结束判据(已有):** `ProviderChunk::Done` 后读 `accumulated_cell` / `tool_calls`;text-only turn = `tool_calls.is_empty()`(store.rs:960-962 现有 accumulate 逻辑)。
- **phase 推进发生处:** 现有 `while let Some(chunk)` 循环的 turn 收尾段(约 store.rs:1290 之后)—— 先解析 DECISION / REVIEW,再决定下一轮采用哪个 PhaseRoute,最后才进入下一轮 `loop {`。

### 2. judge 并入第一轮(5a-3 细化)—— 提示词原文 + 解析规则

**系统提示词:** mode == Agent 时第一轮 `build_system_prompt` 输出追加 judge 段(原文,中文):

```text
## 任务分级
先判断任务性质,输出一行决策,紧接着给出理由:
DECISION: plan     —— 涉及多个文件、多个步骤、或会改动现有代码,需要先规划
DECISION: direct   —— 单个文件修改、简单修复、或直接问答,不需要规划
```

**解析规则(`parse_decision`):** 取第一轮输出第 1 行,`strip_prefix("DECISION:")` + trim → `plan` → `Phase::Plan`;`direct`(或任何其它值/缺失)→ `Phase::Execute`(降级,永不失败)。理由行丢弃不进消息。

**性能:** judge 不独立成调用 —— 第一轮的 model 调用同时完成「判级 + 开始干活」;相比赛道一的「judge 独立调用 + 再执行」**省 1 次调用、零额外 token**。

**测试:** `parse_decision_plan` / `parse_decision_direct` / `parse_decision_missing_defaults_execute` / `parser_ignores_reason_line`。

### 3. model_roles 存储与解析(5a-4 细化)

**持久化:** `ProviderModelSettingsSnapshot`(provider_model_settings/store.rs:46)加字段,`#[serde(default)]` 老配置可解析:

```rust
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct ModelRoles {
    pub judge: Option<String>,   // 未配置 = None → 回落 default
    pub plan: Option<String>,
    pub execute: Option<String>,
    pub review: Option<String>,
    pub search: Option<String>,
}
```

**解析规则:** per-phase 优先 `model_roles[phase]`,否则回落**用户起点模型**(start_response 的 `input.model_id`),再回落 `default_model_id`。既有 `ResolvedModelRoute::resolve(db, &snapshot, model_id)`(provider_api/mod.rs:330)签名不变,phase 路由只是选 model_id 的前置逻辑。

**配置 UI:** MVP **不做界面**,只做存储 + 查询;设置界面「各阶段模型」下拉后置(与现有 provider/model 设置面板同构,复用 `ProviderModelMutationInput::UpsertModel` 通路)。

**测试:** `model_roles_round_trip_through_persistence` / `model_roles_absent_in_old_config_parse_to_none` / `phase_route_falls_back_to_default_when_unconfigured`。

### 4. mode → 阶段映射(5a-5 细化)

`PersistedComposerModeId`(store.rs:2840)三值到流水线的映射:

```rust
fn initial_phase(mode: PersistedComposerModeId) -> Phase {
    match mode {
        PersistedComposerModeId::Agent => Phase::Judge,   // 全流水线
        PersistedComposerModeId::Plan  => Phase::Plan,    // 只跑只读 plan
        PersistedComposerModeId::Ask   => Phase::Execute, // 直答(无工具)
    }
}
```

- `Ask`:跳过 judge,`build_system_prompt` 不带 judge / plan 段,且 `tool_ids = []`(无工具,直答)。
- `Plan`:只跑 plan,`tool_ids` 只读集,产方案 turn 后即终(不接 execute/review)。
- 前端**零改动**:`mode_id` 仍由 composer 选;事件 kind、状态机、`thinkingDelta→thinking` 契约全不动。

### 5. review 反馈回路(5a-6 细化)—— 提示词原文 + 上限行为

**系统提示词:** Phase::Review 的 `build_system_prompt` 追加 review 段(原文):

```text
## 审查
审查执行阶段的改动。从四个维度:安全、代码规范、效率、复用。输出一行结论,紧接着问题清单(若无问题则只有结论):
REVIEW: PASS
REVIEW: FAIL
- 问题 1(文件:位置,说明)
- 问题 2 ...
```

**`parse_review`:** 第 1 行 `REVIEW: FAIL` → `Fail(Vec<String>)`(其余行并入问题清单);`REVIEW: PASS` 或其它 → `Pass`。

**反馈回路:** `Fail(findings)` → 构造 `ProviderMessage { role: User, content: findings 文本 }` `messages.push(...)`(与工具结果同路径,复用 tool-result 消息形态)→ 回到 `Phase::Execute`。

**上限:** `review_rounds` 计数,**>= 3 且仍 FAIL** → `snapshot.error = Some("审查未通过已达上限(3 轮)")` + status Failed(复用现有 Failed 通路,`update_assistant` 落库),不发新事件、不静默丢数据。

**测试:** `review_pass_terminates` / `review_fail_refeeds_findings_as_user_message` / `review_rounds_capped_at_three_marks_failed`。

### 6. 观测与快照(5a-7 细化)—— 具体字段

```rust
// transcript/store.rs,PersistedAssistantSnapshot 新增:
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub phase_log: Vec<PersistedPhaseEntry>,
// { phase: Phase, model_id: String, started_at: String }   —— 只存标识,不存 prompt 片段

// PersistedRequestPayload(transcript/store.rs:186)新增:
#[serde(default)]
pub phase: String,        // 本轮实际阶段;`#[serde(default)]` 兼容老快照
```

- `snapshot.model_id` **保持 input.model_id**(流水线起点,UI 一致性)。
- 7b dev 面板(`ChatRequestInspectorDevPanel.tsx`)渲染 `payload.phase`。
- 7c 用户摘要:「本轮:plan(sonnet) → execute(flash) → review(opus)」。

**测试:** `request_payload_round_trips_phase_field` / `old_snapshot_without_phase_parses` / `phase_log_append_on_phase_switch`。

### 7. route 循环内移(结构性改动)

`run_stream` 现状:route 在**循环外**解析一次(`ProviderApis::stream(&route,...)` store.rs:1272),整轮一个模型。改成:**每 turn 进入时按当前 Phase 解析**:

```text
loop {
  // turn 开始:phase 未变 → 复用上轮 PhaseRoute;变了 → 重新 resolve
  let phase_route = cached_phase_route(phase, &route);   // Route 复用缓存,零额外解析成本
  ... ProviderApis::stream(&phase_route.route, ...)
  // turn 结束:把 accumulated 文本喂给 parse_decision / parse_review,推进 phase,追加 phase_log
}
```

- `start_response`(store.rs:312)、`retry_response`(store.rs:556)的**外层解析不变**:input.model_id / resolve_default 仍是流水线起点。
- 跨 provider 换模型:消息轨道是协议无关的 `ProviderMessage`,每 turn 由适配器按 route 协议重序列化(「wire protocol 归属 Model」已落地)。集成测试钉住:`cross_provider_phase_switch_anthropic_history_openai_continue`(chat_history_integration_tests.rs,Anthropic 历史 → OpenAI 续跑)。

### Stage 落地清单(每阶段独立提交 + 独立验证)

| Stage | 改动文件 | 关键变更 | 验证(新增测试名) |
| --- | --- | --- | --- |
| **A 基础设施** | `phases.rs`(新)、provider_model_settings/store.rs、transcript/store.rs | `Phase` / `PhaseRoute` / `ModelRoles` / `phase_log` / `payload.phase`;route 循环内移 | `parse_decision_*` 3 个、`parse_review_*` 2 个、`model_roles_*` 3 个、`request_payload_*round_trips*`、`*without_phase*parses`、`cross_provider_phase_switch_*` |
| **B judge** | store.rs(build_system_prompt + run_stream) | judge 段提示词 + 第一轮 DECISION 解析分支 | `judge_turn_parse_plan_routes_to_plan_phase`、`judge_turn_parse_direct_routes_to_execute_phase`、`judge_turn_missing_decision_defaults_execute` |
| **C plan / execute 阶段化** | store.rs、tool_catalog.rs、system_tools/store.rs | `build_system_prompt(phase)`;plan 阶段工具过滤(写工具 deny);`snapshot(phase)` | `plan_phase_filters_write_tools`、`execute_phase_keeps_full_catalog`、`system_prompt_includes_plan_policy_in_plan_phase`、`ask_mode_has_no_tools` |
| **D review** | store.rs(run_stream)、phases.rs | review 段提示词 + 反馈回路 + 3 轮上限 | `review_pass_terminates`、`review_fail_refeeds_findings_as_user_message`、`review_rounds_capped_at_three_marks_failed` |
| **E search** | phases.rs、provider_model_settings/store.rs | `Phase::Search` 枚举位 + `model_roles.search` 占位;**不接调用**(检索工具未排期) | `model_roles_accepts_search_role` |

**每阶段验证矩阵:** `cargo test --lib` 全量通过;`clippy --all-targets` 零新警告;`vitest` / `tsc --noEmit` 净;前端事件不变量(kind↔status、content 前缀单调、usage 单调)零破坏;安全不变量(凭证不落盘 / 日志 / 错误、`MutexGuard` 不跨 await、锁序 live→window、HTTP 错误体只留 `error.code/type/status` token)全保持。

---

## 成本 / 性能立场

judge 并入第一轮零额外调用;plan 顶级模型但只读;execute 便宜模型(主要 token 消耗地);review 只跑一轮。整体比「全程顶级模型」省 —— 这正是该功能存在的成本动机,与 RouteLLM「省成本靠把简单查询降级到便宜模型」同构。阶段切换复用 route + 6.1 缓存断点(system 稳定前缀跨请求命中),多调用不放大输入成本。

## 依赖

Stage A-D 依赖已合入 master 的 items 1-7(agent 循环、approval gate、write-behind、7a per-turn payload、6.1 缓存断点)。Stage E 依赖检索工具(未排期)。

