# 模型调用链路审查与改造顺序

> 审查日期 2026-08-29 · 基线 `f0ea27b` · 分支 `feat/stop-reason-truncation`
> 范围 `chat_streaming` / `provider_api` / `chat_context`

## 结论

流式机制、协作式取消、崩溃安全的持久化都做得扎实。**但发给模型的请求内容,对编码场景来说几乎是空的。**

制约准确率的不是这段代码写得好不好,而是它没送出去什么。工具、系统提示词、附件、模式全部缺席 —— 基础设施都已建好,缺的是把它们接进请求的组装层。

## 阅读方式

**章节即执行顺序。** 第 1 项到第 6 项按依赖和收益排列,「第 N 项」只有一个含义。每项包含:

- **问题** —— 现状是什么
- **证据** —— `file:line`,可直接跳
- **待定** —— 动手前必须先定的取舍(这部分是讨论用的)
- **依赖 / 成本**

排在前面不代表先做完;第 2、3 项自包含,可以和第 1 项并行。

| 项 | 内容 | 状态 | 依赖 |
| --- | --- | --- | --- |
| 1 | 系统提示词 + 工具定义接进请求 | **已实现**(1.1a/1.1b/1.1c/1.7 落地;1.2 内层循环 + 1.3 审批门 + 1.4 工具结果 + 1.5 重启降级 + 1.6 系统提示词 落地;steering 外层插队列为后续) | — |
| 2 | 解码终止原因(消除静默截断) | **已实现**(2.1 截断=成功+标注与工具作废、2.2 stopReason 落库、2.3 界面琥珀标注、2.4 非流式 complete 返回原因+压缩降级) | — |
| 3 | 流式落库节流 | **已实现**(3.1 窗口节流 + 3.2 事件保真 + flush 屏障;参考 dsh `SessionWriteBehind`) | — |
| 4 | 超时 + 退避重试 | **已实现**(4.1 空闲超时 + 4.2 输出前重试 + 4.4 退避;参考 dsh 时内化) | — |
| 5 | mode / 附件 / retained_facts 补完 | **已实现**(5b 完整 dsh 图片链路 + 5c 保留事实并入摘要;见 §决策) | 1 |
| 6 | prompt caching 与 thinking | **已实现**(6.1 Anthropic cache_control 断点 + 6.2 三适配器 thinking 通路;见 §决策) | 1 |
| 7 | 请求面可视化 | **已实现**(7a 数据层 + 7c 用户摘要落地;7b 开发者视图 DEV 门控) | 数据层与 1 同期 |

**编号是身份,不是严格次序** —— 真正的先后看「依赖」列。第 7 项的数据层要和第 1 项同期做:第 1 项给它内容,它给第 1 项验证手段。

## 外部参照

2026-08-29 读了两个同类项目的源码,结论落在各项的「待定」里。两者都是 TypeScript。

| | **pi**(`earendil-works/pi`) | **deepseek-harness**(`dsh`) |
| --- | --- | --- |
| 定位 | 可自我扩展的编码 agent CLI | 通用 agent harness,everything-is-a-plugin |
| 规模 | ~237k 行,10 package | ~597k 行,50+ package |
| 架构 | 三层直叠 `ai` → `agent` → `coding-agent` | Cordis 插件容器 + 服务注入 |
| 权限 | **明确不做**,靠容器 / micro-VM | 一等公民:sandbox × approval 组合成 preset |
| 成熟度 | 已发 npm | 开发者预览,自述会破坏兼容 |

**补充实测(2026-08-29,已读源码):**

- **pi 的工具是静态内置八件套,不是动态清单。** `core/tools/index.ts:95-105` 一个 `ToolName` 联合类型锁死 `read / bash / powershell / edit / write / grep / find / ls`,`createAllTools` 穷尽 switch 生成,没有 MCP、没有自定义注册、没有 scope。**pi 根本没有「工具表」这个概念。**
- **pi 的 `tools-manager.ts` 是二进制自举,不是工具的 ML 可见性。** `ensureTool` 下载 fd/rg 二进制到本机、修权限、报告进度 —— 是「命令在不在 PATH」的供应层,不是「哪些工具对模型可见」的表。
- **dsh 的工具可见性 = 作用域链(scope→parent)。** `scope/src/index.ts` 的 `scopeChainOf` 沿 parent 上溯,`scopeTarget` 让 ancestor 监听者收所有 descendant 事件 —— **子作用域继承父作用域的工具,父作用域看不到子作用域的工具**。这就是「按工作区缓存一份」的结构化版本。

**借鉴** —— pi 的双层循环与 `prepareNextTurn` 钩子(1.2);harness 的 `tools/execute` 中间件链(1.3);harness 的提示词分层(1.6);两者一致的 tool 消息角色(1.4)与技能渐进披露(1.1)。

**不借鉴** —— pi 的「不做权限」(NonaCode 的 `execution_policy` 已更完整);harness 的 Cordis 容器(隐式控制流,与本项目穷尽 match、无兜底的风格冲突)。

## 1.1 组件图(来源 → 聚合 → 请求)

```
                    ┌───────────────┐
                    │  工作区选择    │    ← 切工作区 → 快照失效重算
                    └──────┬────────┘
                           ▼
  ┌────────────┐    ┌─────────────────────┐
  │ skill_library │  │                     │
  │ (动态目录)   │  │   tool_catalog       │        ┌──────────────────┐
  │  enabled     │─▶│   聚合层(按工作区)  │───────▶│ build_request_   │
  ├────────────┤  │                     │        │ messages          │
  │ mcp_server │  │  enabled → 候选      │        │ (1.7 接缝)        │
  │ (工具schema) │─▶│  permission → 裁减  │        │ ProviderRequest   │
  ├────────────┤  │  execution_policy   │        │   system          │
  │ system_tools │  │  → 裁减            │        │   messages        │
  │ (静态6个)  │─▶│  deny → 不进清单     │        │   tools (新增)     │
  └────────────┘  │                     │        └──────────────────┘
                    └─────────────────────┘
                           │
                           └── candidates(deny 不裁) → 最终 tools
```

- **来源**:`skill_library`(动态目录)、`mcp_server`(每服务器一组 schema)、`system_tools`(静态 6 个 id)
- **聚合** `tool_catalog`(放 `store.rs`):按工作区缓存快照;`enabled` 决定候选,`execution_policy` 裁减,`deny` 直接不进清单
- **产出** 最终 tools,进 `ProviderRequest`

## 现状:今天实际发出去的请求

`ProviderRequest` 只有三个字段,其中 `mode` 标了 `#[allow(dead_code)]`:

```rust
ProviderRequest {
    messages: [
        { role: "user",      content: "…" },
        { role: "assistant", content: "…" },
        { role: "user",      content: "…" },  // 触发消息,强制置末
    ],
    system:  None,
    mode:    "agent",   // 硬编码,无消费者
}
```

已建好但没接进请求的能力:

| 缺失 | 现状 | 归属 |
| --- | --- | --- |
| `tools` | `skill_library` 4492 行、`mcp_server` 3364 行、`system_tools`、`execution_policy` 全部就绪 | 第 1 项 |
| `system` | 预算侧已为它保留 720 token(`chat_context/mod.rs:324`) | 第 1 项 |
| `attachments` | composer 完整校验后丢弃,`PersistedChatMessage` 无字段承载 | 第 5 项 |
| `retained_facts` | checkpoint 表已写入,构建请求时不读 | 第 5 项 |
| `thinking` / `reasoning` | 事件类型、快照字段、界面渲染都在,无适配器产出 | 第 6 项 |

请求面由 `build_request_messages`(`chat_streaming/store.rs:1171`)构建;`system` 与 `mode` 在 `store.rs:269` 和 `:485` 两处均为字面量。

---

# 第 1 项 · 系统提示词 + 工具定义接进请求

**决定它是不是 agent。其余各项都是这个的下游。**

## 问题

模型只能输出文本,不能读文件、不能跑命令、不能搜索。它对代码库一无所知,只能根据用户手打进去的内容猜。

系统提示词同样缺席,所以模型也不知道:有哪些工具、工作区长什么样、项目用什么技术栈和约定、操作系统和 shell 是什么、用户说中文。

这两条必须一起设计 —— 提示词要描述有哪些工具,工具要和 mode 的权限边界对齐。

## 证据

- 15 种事件类型里 6 种工具相关的永远不会触发
- `decide_tool_call` 恒返回 not found —— `chat_streaming/store.rs:559`
- 适配器只解析文本增量和 usage
- 预算模型 `SYSTEM_SOURCE_TOKENS = 720` 已为提示词留额度,请求侧却是 `None` —— **预算侧假设它存在**

当前形态因此是:**一个恰好开在文件树旁边的聊天窗口,还不是编码 agent。**

## 待定

**1.1 工具清单从哪来。** 三个来源(`skill_library` / `mcp_server` / `system_tools`)要汇成一份给模型的清单。

> **已定(2026-08-29):**
>
> **1.1a 聚合层放 `chat_streaming/store.rs` 的 `tool_catalog`。** 统一从三个来源读取并组装成一份工具清单。来源各自独立(技能目录 / MCP 服务器 / 静态 id 系统工具);`execution_policy` 是唯一跨来源权限裁决,接到聚合层;适配器只拿 OpenAI 风格 schema。
>
> **1.1b 按工作区缓存一份快照,会话共用。** 工作区切换时失效重算。技能、MCP 是工作区语义,系统工具是应用级,以「当前工作区 + 应用全局」合成。快照缓存在聚合层,每次请求从快照取,不重算。
>
> **1.1c 「可见」与「可执行」分离。** 技能/MCP 的 `enabled` 决定工具**进不进清单**(可见);`execution_policy` 决定能否**实际执行**(可执行)。合成规则一条,放聚合层:`enabled` + 工具级权限 + `execution_policy` = 最终清单;**`deny` 优先于一切,被 deny 的工具直接不进清单**(不展示、不灰置、不弹权限页)。
>
> **合成规则(已定):** 来源各自的启停(技能/MCP)决定«是否加入候选»;系统工具权限与 `execution_policy` 在候选上做裁减;被裁减的不进请求。**无部分可见态** —— 没有"可见但不可用"。
>
> 三个来源开箱状态(2026-08-29):
>
> | 来源 | 数据形态 | 作用域 | 启用方式 |
> | --- | --- | --- | --- |
> | `system_tools` | 固定 6 个 id(`workspace.inspect` / `filesystem.read` / `filesystem.write` / `terminal.exec` / `network.request` / `mcp.call`),带权限 | **应用级单例** | 权限本身 |
> | `skill_library` | 动态目录扫描,`enabled` / `enabled_by_default` / `always-on` | 有 scope 字段 | 显式开关 + 依赖守卫 |
> | `mcp_server` | 每 MCP 服务器一组工具定义(`name` / `description` / `inputSchema`),完整 OpenAI schema | **无 per-workspace 归属** | 服务器级启停,工具不可逐个开关 |

**1.2 agent 循环的形状。** 现在是「一次请求 = 一次响应」。有工具就必须多轮:模型调用 → 执行工具 → 结果回填 → 再调用。

> **实现(2026-08-30):`run_stream` 内层循环已落地。** 一次 `start_response` 内:适配器解析 tool-call delta → 每轮收集 → 权限/审批门裁决(1.3,`ask` 停表等 `decide_tool_call`)→ 执行器(模拟,确定性 fixture)→ 结果回填 → 再调用,直到模型只回文本。工具调用全程持久化到 `PersistedAssistantSnapshot.tool_calls`(`upsert_tool_call`),前端 `ChatToolCallPanel` 直接渲染审批按钮/结果。适配器三个协议(`anthropic-messages` / `openai-completions` / `openai-responses`)都解析 tool-call delta(tool_use 块累积 / tool_calls 增量累积 / function_call 输出)。
>
> **steering(外层循环插队)列为后续,未在本轮实现。** 完整 steering 需要把 `chat_turn_queue` 的「整轮后 dispatch」改成「run 进行中插进下一轮」,牵扯 queue 状态机(`claim_next` 的 sending 不变量)、`reserve_run` 单活跃语义、前端 composer 交互 —— 方案原文「这会增大第 1 项的规模」的告诫成立。当前边界:一次用户消息 = 一次 agent run(内层循环完整),用户可经过审批门实时干预每个工具调用;跨消息的 agent 会话延续作为 1.2 的后续。
>
> **已定:给 `run_stream` 套外层循环,不新建编排层。** 参照 pi 的双层结构(`agent/src/agent-loop.ts`):内层 `while (还有工具调用 || 有插队消息)`,外层等后续消息。两个钩子值得照搬 —— `prepareNextTurn`(轮间压缩、换模型、换 thinking 档位)和 `shouldStopAfterTurn`。
>
> **steering 注入放在外循环的内部,作为折叠成外层循环的自然结果。** pi 的 `getSteeringMessages` 钩子:agent 干完一步、停下来检查「有没有用户新输入」时,把新消息插进当前轮。用户看到 agent 跑偏能立刻纠正,agent 立即转向,不用等整轮结束。
>
> **决策:steering 纳入第 1 项。** 折叠成外循环时,`getSteeringMessages` 是循环的自然组件,和队列揉在一起会互相干扰。但**队列现状会被改变**:现在是「等整轮结束才发下一条」,spreering 是「插进当前轮」。`reserve_run` 的「同作用域单活跃」不变量、`ensureChatContextReady` 的轮间预算重算都要重看。这会增大第 1 项的规模。
>
> **全流程流式展示已定:纳入第 1 项,后端管道 + 展示层两个视图。**
>
> - **后端管道**:pi 双层循环天然产生所有事件 —— 工具调用 / 工具结果 / 技能的每一步都能推进。展示层现有的事件流接上 `ToolStarted` 等事件即可,不用新架构。
> - **展示层(第一个:后端 → 前端)**:现有 `ChatToolCallPanel.tsx` 已存在,只是没有数据。工具一接入,事件流自然有展示。
> - **展示层(第二个:前端 → 后端)**:这是「用户在 agent 运行时输入」的 steering —— 名字早期误译为「前端→后端」,与展示无关,是**可干预**。`ChatComposer` 现在「等 `responseActive` 结束才收下一条」,要支持 steering 得改成「能插队」。
>
> 已存在的工具事件(`ToolRequested` 等)在 `ChatStreamingUpdateKindDto` 里都有,工具一轮轮的推进自然就通过 Channel 推给前端。

**1.3 审批门怎么接。** 骨架已在(`AwaitingApproval` 状态、`decide_tool_call` 命令、`tool_calls` 字段),但没有接线。

> **已定(2026-08-29):走 dsh 的 `tools/execute` 中间件链。** 工具执行 = 一层层包起来:权限 / 超时 / 沙箱 / 审批各是独立中间件,`return next()` 放行,不通过就不进下层。`execution_policy` 作为唯一裁决器:`ask` / `allow-always` / `deny` 三者是它的输出。**审批失败直接走 1.1c 的"不进清单"。**
> **与 1.1c 一致:** 被 `deny` 的工具不进清单;`ask` 的工具进清单但停在审批门;`allow-always` 直接放行。中间件链的一个"审批层次"就承载这三个状态。
> **注意 pi 的经验:** 审批必须在**执行前一刻**做,不能提前在入清单时就决定 —— 它把 `beforeToolCall` 挂在执行器分类和 dispatch 之前,链式执行。NonaCode 沿用 `decide_tool_call` 命令作为链上最后一环,是 UI 到审批的唯一入口。

**1.4 工具结果放哪。**

> **已定:加第三个 `PersistedChatRole` 变体。** pi 和 harness 都有独立的 `ToolResultMessage` 角色 —— 两个独立实现的一致选择,说明这是正路而非权宜。
> **仍待定:** 放 segment 0 崩溃恢复逻辑不用动,但工具输出体积大,而 segment 重写正是第 3 项要治的瓶颈。这和 3.3(要不要拆表)是同一个决定,合并考虑。

**1.5 进程重启时门口的请求怎么办。** 数据库里留着 `AwaitingApproval`,内存里没有等待者。

> **已定(2026-08-29):降级为 `stopped`,让用户重问。**
>
> **关键事实:** 重启后**对话历史不丢**(在 `chatHistorySegment.messages_json`),丢的只是**执行上下文**(`runs` map / 等待审批的执行器)。`build_request_messages` 会完整重建请求面,所以用户重问时,模型看得到之前"助手提议调用 `filesystem.write`、理由是什么" —— **它知道为什么。**
>
> 真正失效的是审批本身:它挂在执行上下文上,重启后等待者已不存在,这条审批**必然失效**。A 方案不是让失效审批继续挂着,而是承认失效、干净收掉。
>
> **与 1.3 的衔接:** A 和 C(强制拒绝)在"历史保留"上无区别,区别只是那条消息的终态措辞。选 A(`stopped`,非 `failed`)因为用户没做错任何事,不该记一次失败;且和 `decide_tool_call` 的"可停可重问"语义一致 —— 审批的产物本就是「执行 / 不执行」,重启后没有执行者,「停止」是唯一诚实的转态。

**1.6 系统提示词的结构。**

> **倾向:分两层 —— 稳定的 system section + 易变的 dynamic context。** harness 的提示词是有序注册表(`core/system-prompt/src/index.ts`),每个 section 有 `name` / `order` / `text`(静态文本或每次组装求值的函数);而**易变内容物化成 user-role 快照**,不放进 system。
> **这个决定必须在第 1 项做,不能等第 6 项** —— 提示词结构定错了,缓存断点就没地方放。

**1.7 转换接缝显式化(A)。** `build_request_messages` 现在是 `store.rs:1171` 的私有函数,过滤规则(跳空内容、跳活跃占位、触发消息置末、摘要前置、触发消息置末)藏在函数体内。

> **已定(2026-08-29):并入 1.1a 的实现范围,原地升级成带类型签名的接缝,不新建文件。** pi 的 `AgentLoopConfig.convertToLlm` 给了范式:类型上强制「内部消息」与「线上消息」不是同一个东西。具体:
>
> ```rust
> fn build_request_messages(
>     conn: &Arc<Mutex<Connection>>,
>     conversation_id: &str,
>     trigger_message_id: &str,
>     excluded_message_id: Option<&str>,
>     tools: &ToolCatalogSnapshot,        // ← 来自 1.1a 聚合层
> ) -> Result<ProviderRequest>            // ← 一次装好 system + messages + tools
> ```
>
> - `tools` 参数从聚合层进来 —— 这就是 1.1a 的对接点
> - 返回 `ProviderRequest` 而非 `Vec<ProviderMessage>` —— system、messages、tools 一次装好
> - 两处调用点(`start_response` 269 行、`retry_response` 485 行)从"各自填 `system: None`"改为"只传 `tools`",`system` 统一由这里生成
> - **测试独立**:摘要前置 / 过滤活跃占位 / 触发消息置末这些规则,直接测它,不钻 store 私有函数
> - **依赖:** 不能单独落地,`ProviderRequest` 加 `tools` 字段、返回类型变宽,必须与 1.1a 的 `tool_catalog` 一起做。它是第 7 项(请求面可视化)的数据来源,第 7 项展示的正是这个函数的输出。

## 依赖 / 成本

无依赖,但**成本最大且需要先出设计**。1.2 和 1.4 是结构性决定,改错了后面要返工。

---

# 第 2 项 · 解码终止原因(消除静默截断)

**已实现(2026-08-30)。自包含,不依赖第 1 项。**

> **落地摘要:**
> - **2.0 架构**:`ProviderChunk` 新增 `StopReason(String)` 变体 —— 穷尽 match 的 normal form,编译器强制所有分发点处理。流式:各适配器在终止帧(Anthropic `message_delta.stop_reason` / Completions `finish_reason` / Responses `response.incomplete`)解析并 flush 在 `Done` 前;非流式:`ProviderApis::complete` 返回 `CompletionOutcome { text, stop_reason }` 三适配器同签。
> - **2.1 截断 = 成功 + 标注**。复用 `completed` 状态,diff 沿 `snapshot.stopReason` 透传;若该轮带工具调用,所有调用一律作废(`Failed` + `turn truncated: tool call voided`,不执行、不 re-feed、不自动重试 —— 上限不变重试必再截断,防死循环)。
> - **2.2** `PersistedAssistantSnapshot.stop_reason`(`serde(default)` + `skip_serializing_if`,老数据兼容);`run_stream` 终态窄更新 `update_stop_reason`,不覆盖 content/status/usage。
> - **2.3** 界面复用 `completed` kind,footer 琥珀色「回答被截断({reason})」标注(仅截断原因),协议不动。
> - **2.4** `complete` 签名改为带原因;`summarize_history` 检测到截断原因 → 按 transport 失败降级到固定模板,**截断摘要不再进入压缩历史**。
> - **测试**:Rust 702(新增 StopReason 三适配器解析、finish_reason 过滤 tool_calls、incomplete→StopReason、截断作废落库、stop_reason round-trip、complete 三协议截断标签);TS 2137(面板截断标注正/负例);tsc / hardcoding guard(17 baseline,0 new)/ security gate 通过。

## 问题

一次撞上输出上限而被截断的回答,和一次正常完成的回答,**在数据库和界面上完全一样** —— 状态 `completed`,没有任何警告。

对聊天应用这是小瑕疵;对编码工具是实打实的危险:**截断的代码看起来就像写完的代码**,用户直接拷走就用。一次大文件重构或多文件改动很容易超过 4096。

## 证据

三个适配器行为互不一致:

| 适配器 | `max_tokens` | 终止原因处理 | 位置 |
| --- | --- | --- | --- |
| Anthropic Messages | 流式 4096 / 非流式 1024 | `message_delta` 只取 usage,`stop_reason` 直接忽略 | `anthropic_messages.rs:158` / `:119` |
| OpenAI Completions | 不传,用服务端默认 | 注释原文:`finish_reason without content is a no-op here` | `openai_completions.rs:143` / `:185` |
| OpenAI Responses | 不传 | `response.incomplete` → `Error("provider_incomplete")` | `openai_responses.rs:174` |

Responses 已经把截断当错误了,另外两个静默放过 —— 无论最终选哪种语义,三者都要对齐。

## 待定(已决策)

**2.1 截断算成功还是失败。这是产品语义,不是实现细节,决定其余所有取舍。**

- **算成功**(`completed` + `stopReason: maxTokens`)—— 文本有效,只是不完整。界面提示「回答被截断」,用户自己决定要不要续写。不进重试路径。
- **算失败**(`failed` + error)—— 半截代码等于坏结果,应该像其他失败一样可重试。但有死循环:上限不变 → 重试必然再截断。选它的话 `max_tokens` 可配就不是下一项而是**同一项的必要组成**,成本翻倍。
- **第三种(pi 的做法):截断是「使该轮工具调用全部作废」的信号。** 文本保留、状态 `completed`,但该消息里的**所有工具调用一律标记失败**,回一条错误结果让模型重发。理由写在 pi 的注释里:流式工具参数用尽力 JSON 修复解析,截断后可能「解析通过且校验通过但内容静默不完整」,执行这种调用是危险的(`agent/src/agent-loop.ts:379`)。

> **已决策(2026-08-30):「算成功」+ 工具作废。** 截断轮的所有工具调用标记 `Failed`("turn truncated: tool call voided")、不执行、不自动重试(上限不变 → 重试必再截断,防死循环)。在本次实现中一并落地,不拆两步。

这也回答了 2.4:拆不拆取决于 2.1 怎么选。

**2.2 停止原因存哪。** 倾向加在 `PersistedAssistantSnapshot` 的 JSON 里,用 `serde(default)` —— 跟 `tool_calls` 同一套路,**不需要数据库迁移**,老数据自然反序列化。但这意味着它长期留在 transcript 里。如果只当瞬时诊断,就不该落库,只走事件。

> **已决策:落库。** `snapshot.stop_reason`(`serde(default)` + `skip_serializing_if`),终态窄更新,老转录自然兼容。长期保留成本与 `request_payload` 同级,且它能解释「为什么这轮 `completed` 但内容不完整」,值得留在历史上。

**2.3 界面怎么表现。** 15 种事件 kind 里没有「截断」。复用 `completed` 让界面读 `stopReason`(不动协议),还是加一种新 kind(更显眼)?

> **已决策:复用 `completed` + 琥珀标注。** 事件协议不动;组件区在 footer 读 `stopReason`,仅截断原因显示「回答被截断({reason})」,正常原因(`stop` / `end_turn`)不显示。

**2.4 非流式路径要不要一起管。** `ProviderApis::complete` 只返回 `String`,拿不到停止原因。它的调用方是上下文压缩 —— **被截断的摘要会永久污染压缩后的历史**,危害比聊天截断更隐蔽。但改它要动签名和 `chat_context` 的调用点。

> **已决策:一起管。** `complete` 改为返回 `CompletionOutcome { text, stop_reason }`;`summarize_history` 对截断原因按 transport 失败降级到固定模板,截断摘要不入库。

## 依赖 / 成本

无依赖。选「算成功」则成本小(仅适配器 + store + TS 镜像);选「算失败」则连带 `max_tokens` 可配,要动 `provider_model_settings`、迁移、设置界面。

---

# 第 3 项 · 流式落库节流

**自包含,可与第 1 项并行。**

## 问题

`run_stream` 收到每一个文本增量都会走完整套流程:

1. 锁 mutex → BEGIN
2. SELECT **整个** `messages_json`
3. serde 解析**整个**数组
4. 改一条消息的 content
5. 序列化**整个**数组
6. 写回**整个** blob → COMMIT
7. **再锁一次** → SELECT → **再解析整个数组**(`read_one_message`,只为拼事件 DTO)

单个 delta 的代价是 **2 次全量解析 + 1 次全量序列化 + 1 次全表 blob 写入 + 2 次加锁**,且与对话总长度成正比。整个响应是 **O(token 数 × 对话体积)**。

50 条消息、`messages_json` 100KB、回答吐 2000 token,就是约 **200MB 的 JSON 序列化和 200MB 的 SQLite 写入**,只为一个回答。编码场景对话又长回答又长,正好落在最差象限。

更麻烦的是这些操作全挤在同一个 `Arc<Mutex<Connection>>` 上,而 transcript 读取和上下文预算计算用同一把锁 —— **流式写回会直接卡住界面自己的读取。**

## 改造方向(不动数据模型)

增量在内存里累积,按时间(100–200ms)或字节数节流落库,终态强制刷一次;事件 DTO 直接用内存快照拼,不回读数据库。崩溃最多丢一个节流窗口,终态一定完整。

前端是同形状的问题:每个事件 `cloneChatMessage` 全量克隆、`startsWith` 全量比对,再触发一次 React 重渲染,无批处理。

## 待定

**3.1 节流粒度。** 按时间、按字节,还是两者取先到?这决定崩溃时最多丢多少 —— 现在是 0。

**3.2 前端要不要一起节流。** 前缀单调性校验是真在查不变量(见「做得好的地方」),节流会让校验粒度变粗。是保留逐事件校验但节流渲染,还是两者都节流?

**3.3 要不要顺手改数据模型。** 整段对话在一个 JSON blob 里,节流降低了写入频次但没降低单次成本。拆表是更彻底的解法,但和第 1 项的 1.4(工具结果放哪)是同一个决定 —— 可能该合并考虑。

## 决策(2026-08-30,参考 dsh 架构)

**参考**:dsh(`/e/deepseek-harness`)把流式持久化做成三层 —— 追加事件日志 + write-behind 批量落库 + 内存投影消费:
- 每个 chunk 是追加日志事件(`agent-loop/agent.ts:350`),落库是 SQLite 增量插入,不存在整段 JSON 的读-改-写;
- 落库走 `SessionWriteBehind`(`session-persistence/src/write-behind.ts`):纯时间窗口 `DEFAULT_WRITE_BATCH_MAX_DELAY_MS = 200`(`coordinator.ts:30`),事件入队零阻塞,200ms 后批量写,失败保留重试,`flush()` 是持久化屏障;
- 消费侧 `session-projection` 在内存折叠事件成投影,前端读 `snapshot()`/`onChanged()`,读取不碰数据库。

**3.1 已决策:纯时间窗口 200ms(对齐 dsh)+ 字节安全上限 64KB(取先到)。** 落库频率从「每 token 一次」降到「约 5/s」。dsh 用纯时间已被验证;字节上限是防慢速模型下窗口拖太长(崩溃丢太多)。崩溃最多丢一个窗口(≤200ms 或 ≤64KB),终态强制 flush 保证完整。

**3.2 已决策:前端零改动,事件保持实时。** 采用 dsh 的形态:**事件(内存快照拼 DTO)每 delta 实时发,落库批量**。前端每 delta 收到事件,`startsWith` 前缀校验天然成立(内存快照逐 delta 单调扩展);真正消除的是后端 DB 写放大(锁竞争、全量重写),这才是性能瓶颈。前端成本(每 delta clone/setState)本就低,不必节流,也不动协议。

**3.3 已决策:不拆数据模型,留给 1.4 合并决策。** 拆表(工具结果独立存储、增量 append)是更彻底的解法,但与第 1 项 1.4 是同一个决定,不在本项摊开。本项先把热路径从 O(token × 体积) 降到 O(窗口数 × 体积)。

## 实现方案(异步 write-behind)

- `run_stream` 每轮 turn:spawn 一个后台 writer task(持 conn),通过 `tokio::sync::mpsc::unbounded_channel` 接收 `WindowWrite { content, usage }`;
- `on_chunk` 保持同步:TextDelta/Usage 只更新内存快照(`PersistedChatMessage`,turn 开始时读一次 baseline)并发实时事件;到窗口(200ms 或 64KB)则 `try_send` 给 writer,不碰 DB;
- 事件 DTO 直接用内存快照拼(`to_message_dto`),**不回读数据库**;
- 每轮 turn 结束(工具执行前 / 下一轮):`flush` 窗口 → `drop(sender)` → `writer.await`(writer 收到 `None` 先落库 pending 再退出),保证 `upsert_tool_call` 读到最新 content;
- 终态:flush 后 `update_assistant` terminal(现有 `:1390`)不变,天然是最终落库点。

## 落地(2026-08-30,已实现)

**架构:** `run_stream` 全程一个 writer task(而非每轮一个),吃 `mpsc::unbounded_channel<WriteMsg>`,`WriteMsg::Window(WindowWrite)` / `WriteMsg::Flush(oneshot)`。事件通道仍实时,DB 写按窗口批量 —— 与 dsh `SessionWriteBehind` 同构,`Flush` 即 dsh 的 `flush()` 持久化屏障。

- **窗口节流(on_chunk 侧):** 首个 delta 打开窗口并起动时(**此前实现让 `started` 只在 due 时置位,时间阈值因此永不触发,只有字节上限生效;测试捕捉后修复**),之后 `now.started ≥ 200ms || bytes ≥ 64KB` 取先到,`due` 时把整窗(`content + 挂起 usage`)`send` 给 writer 并从 `now` 开新窗。window cell 与 live cell 锁序统一 live → window。
- **事件保真(3.2):** 内容增量**追加**到 live cell(而非用整轮 cell 替换 —— 跨轮保持前缀单调性,前端 `startsWith` 校验跨轮成立),status 置 `Streaming`(baseline 是 `Pending`,首个事件必须已转 streaming);usage 只记入窗口待 flush;DTO 全部拼自 live cell,零回读。
- **flush 屏障:** `flush_window`(工具执行前 / 截断前)把未发窗口补发为 `Window` 再发 `Flush` 并等 ack —— 之后 `upsert_tool_call` 读到最新 content;`flush_barrier`(终态)刷完残余后 `drop(write_tx); writer.await` 使写线程干净退出,`update_assistant` 仍是最终落库点。
- **成本:** 每 delta 从「锁+事务+全量读改写+二次回读」降至「内存 push + 窗口判断」,热点 DB 写为 ~5 次/s × 窗口数。

**验证:** 新增 7 个测试(窗口开关与字节预算、无待 flush 空屏障、屏障 ack 后才能读到已落库内容、通道关闭排空、usage-only 窗口不碰 content 等);全量 `cargo test --lib` 709 通过、`vitest` 2137 通过、`tsc`/`clippy` 净(另修了 item 2 遗留的 `ChatAssistantResponsePanel.test.tsx` 类型错误)。

## 依赖 / 成本

无依赖。中等成本,收益是长对话下的体感。

---

# 第 4 项 · 超时 + 退避重试

## 问题

**请求没有任何超时。** `provider_client` 明确支持超时形参,流式调用传的是 `None` —— 无连接超时、无读取超时。连上后服务端静默就永久挂起;因为 `reserve_run` 拒绝同作用域第二个响应,这个对话会一直被占着。用户还能手动停止,但没有自动恢复,也**无法区分「模型在想」和「连接已死」**。

**瞬时故障不重试。** 429 / 503 / 连接中断直接判 `failed`,无退避、不读 `Retry-After`。代码里出现的 "retry" 全指用户手动重试。长上下文会话遇到一次 429,就要全量重新灌一遍输入 token。

## 证据

- `provider_api/mod.rs:47` —— `provider_client(proxy, None)`
- `chat_streaming/store.rs:924` —— `settle_terminal_state`,无退避分支
- `chat_streaming/store.rs:441` —— 重试用 `resolve_default`,即当前默认模型而非失败那次的模型

## 决策(2026-08-30)

**4.1 已决策:chunk 间空闲超时 120s,不做总超时。** 流没有固定节奏,推理模型思考期间 provider 仍持续发字节(即使内容被适配器忽略),总超时会误杀长思考。空闲超时 = 距上一次**收到字节**,只有服务端真正静默才触发。120s 保守 —— 误杀(判 failed + 用户重试 + 重灌输入 token)的代价远大于多等。超时参数化(`Option<Duration>`),默认 `STREAM_IDLE_TIMEOUT = 120s`,测试传短值。连接阶段(TCP/DNS/首响应头)不单独设超时:依赖系统栈秒级失败,且那不是「永久挂起」的主要来源。

**4.2 已决策:只自动重试「尚未产生任何输出」的失败。** 自动重试与事件流安全性的边界是:**`on_chunk` 只在读循环里被调用** —— `send()` 阶段失败和 HTTP 状态检查阶段的失败必然发生在任何输出之前,重发同一请求不会重复任何事件。因此:
- **可重试**:`send()` 阶段 transport 失败(connect / timeout / DNS / TLS)、HTTP `429 / 500 / 502 / 503 / 504`。
- **不可重试**:HTTP `400 / 401 / 403 / 404` 等(配置/请求错误,重试无意义)、**读循环内任何失败**(read failed / read timeout / provider error frame —— 可能已吐内容,自动重试会造成前端事件流不一致;保持现状判 `failed`,用户手动重试)。
- 「已吐一半再中断」的答案是:**不自动重试**(读循环错误一律不可重试),文本保留现状(判 failed,内容已在库中,用户可手动重试或继续)。

**4.3 已决策:自动重试必然保持原模型(同一 route 原样重发);手动 `retry_response` 保持「当前默认模型」现状,显式 fallback 链独立立项。** 自动重试就是重发同一请求,模型当然不变,不存在「换成默认」的问题。手动重试换默认模型有注释理由(避免卡死已下架/禁用模型)且现有测试锁定该行为;「模型不可用时的显式 fallback 链」是独立设计,不在本项摊开。

**4.4 已决策:provider 请求级重试(适配器内),非 turn 级。** 整轮重来要重新 build request + 重复 Started 事件 + 重灌全部输入 token;请求级只在首字节前重发同一请求,省 token 且事件流干净。退避:**指数 500ms 起(500ms / 1s),最多 3 次尝试**(1 原始 + 2 重试),重试等待期间响应 cancel(用户停止立即生效)。**不读 `Retry-After`**(固定退避保持简单;`Retry-After` 留作后续)。

**4.5(补充)非流式 `complete` 也加总超时 60s,不重试。** 压缩 summarize 是后台任务,失败已有 fallback(判 failed 降级),重试收益低;但「请求无任何超时」同样适用它,加一个总超时防止挂死。

## 实现方案

- `provider_api/mod.rs`:新增 `StreamFailure { label, retryable }`(带分类的错误类型,`Display` 输出 label,`retryable` 决定是否自动重试);`ProviderApis::stream` 加 `idle_timeout: Option<Duration>` 参数 + 重试包装循环;`ProviderApis::complete` 加 `timeout: Option<Duration>`。
- 三个适配器:stream 签名加 `idle_timeout` 透传 + `on_chunk` 改为 `&dyn Fn + Send + Sync`;读循环 `stream.next()` 包 `tokio::time::timeout(idle_timeout)`(与 cancel 用 `select!` 共存,cancel 优先);错误点改为返回 `StreamFailure`(send 失败 retryable=true,HTTP 按状态码,读循环 retryable=false)。complete 的 `send()` 包总超时。
- `chat_streaming/store.rs:1198` 调用点传 `Some(STREAM_IDLE_TIMEOUT)`;`chat_context/store.rs:945` 传 `Some(COMPLETE_TIMEOUT)`。
- `on_chunk` 约束从 `+ Send` 收紧为 `+ Send + Sync`(重试需要多次借用同一闭包);现有调用方捕获的 Arc/Mutex/Channel 均 Sync,编译验证。

## 依赖 / 成本

无强依赖。中等成本,收益是长会话不再被一次 429 / 一次静默挂死卡死。

## 落地(2026-08-30,已实现)

架构与决策一致,实现细节两处与文档有出入,均按更简方向:

- **`stream` 返回类型改为 `Result<(), StreamFailure>` 端到端**(适配器直接返回 `StreamFailure`,不经 anyhow)。这样分类是类型系统的承诺:不可重试的失败在适配器内就确定了,包装循环不再需要逆向解析 anyhow 字符串——错误 label 全是代码自有,不存在泄漏面。`complete` 仍是 `anyhow`(label → `error.to_string()` 直接可读)。
- **超时实现走了 reqwest client 总超时,而非 select! 包 send**。reqwest 的 `Client::builder().timeout()` 同时覆盖 connect / 等待响应头 / 读 body,一个 deadline 就是「整个请求」的总超时,不必手写 select!。`ProviderApis::complete(route, prompt, timeout)` 把 `timeout` 透传给 `provider_client(proxy, timeout)`。
- **读循环空闲超时走共享 `next_chunk` 辅助函数**(`provider_api/mod.rs`),`tokio::time::timeout(idle_timeout, stream.next())` 与 cancel 在 `select!` 里共存、cancel 优先;没有合并进单个 `timeout()` 的原因是流式响应希望「距最近一次字节」重新计时,而 reqwest 的 client timeout 是绝对总时限——符合 4.1 对空闲超时的定义选择,因此与 complete 路径用同一 `Some(Duration)` 参数但语义不同。

实现清单:

- `StreamFailure { label, retryable }` + `Display`(`label (retryable)`)+ `From<anyhow::Error>`(label, retryable=false,覆盖 client 构建等本地配置错)。
- 常量:`STREAM_IDLE_TIMEOUT = 120s`、`COMPLETE_TIMEOUT = 60s`、`STREAM_RETRY_BACKOFFS = [500ms, 1s]`(最多 2 次重试 = 3 次尝试)。
- 分类:`transport_is_retryable`(reqwest `is_timeout() || is_connect()`)与 `http_status_is_retryable`(`429/500/502/503/504`);读循环失败(读错误 / 空闲超时 / SSE error 帧)一律 `retryable: false`。
- 重试包装循环:`stream` 内 `loop`,失败 retryable 且 `attempt < 2` 时 `select!`(biased,cancel 优先)等待退避后重试;返回最后一个失败。cancel 可中止重试等待。
- 调用点:`chat_streaming/store.rs` 传 `Some(STREAM_IDLE_TIMEOUT)`(读循环每 chunk 间隔 120s 上限,judgment 期永不误杀);`chat_context/store.rs` 传 `Some(COMPLETE_TIMEOUT)`(summarize 60s 总超时,失败降级 fixed template 不变)。

错误 label 全部保持代码自有:未出现任何 URL / 请求体 / 凭据 / chunk 文本。

测试:`provider_api` 新增 6 个。`http_statuses_classify_retryable`(429/5xx 可重试 vs 4xx 不可);`stream_retries_a_retryable_http_failure_once`(fake server 503→200,重发成功且恰 2 次请求);`stream_gives_up_after_max_attempts`(全部 503,3 次尝试后退避耗尽,label 含 `http status 503`);`stream_does_not_retry_a_client_config_failure`(401 单次请求无重试,`retryable=false`);`idle_timeout_fires_on_silence_but_not_activity`(首 chunk 后挂起 → 空闲超时触发,label 含 `idle timed out`,`retryable=false` + 已收 chunk 校验不重复;正常流在界内完成不受影响);`complete_timeout_fires_and_labels_timeout`(silence 服务器 100ms 总超时,label 含 `(timeout)`)。

验证:全金字塔绿 —— cargo 715、vitest 2137、tsc 干净、clippy 仅剩既有 app_settings 无关警告。提交 `feat(chat): item 4 — ...`。

---

# 第 5 项 · 附件 / retained_facts 补完

> 5a(mode → 自动模型路由)已单领延后,见文末「延后项 · 5a」。

**第 1 项已落地:system 通路、tools、agent 循环都在。** 剩下的两处半成品:

## 5b. 附件被彻底丢弃

`chat_composer/store.rs:315` 认真校验了附件数量、大小、id 去重,但 `transcript/store.rs` 里一次都没出现 attachment —— `PersistedChatMessage` 根本没有附件字段。所以附件校验完就没了,既不落库也不进请求。**用户拖一个文件进去,模型什么都收不到。**

**待定:** 有了工具之后,附件是否还需要独立通路?模型能自己读文件的话,「附件」可能退化为一条路径提示而非内容嵌入。这个判断要等 1.1 定了工具清单才好下。

## 5c. 压缩丢掉结构化事实

摘要是一段 prose,以 `role: "user"` 加 `[Compacted conversation context]` 前缀塞在最前面。编码对话跨压缩后真正要保住的是精确文件路径、符号名、之前的 diff,散文摘要留不住。

`chat_context_checkpoint` 表里有 `retained_facts_json` 并且会写入,但构建请求的 SELECT 只取 `compacted_through_sequence, summary` —— **结构化事实存了但不发**。

定位:`chat_streaming/store.rs:1197`(SELECT)、`:1218`(拼摘要)

**待定:** 事实以什么形式进请求?独立的 system 段落,还是并入摘要文本?前者要等第 1 项的 system 通路。

## 决策(2026-08-30)

用户拍板:**5b = 完整 dsh 图片链路**,**5c = 保留事实并入摘要 user 消息**。5a(mode → 自动模型路由)已单领延后。

### dsh(最新 `deepseek-harness`)附件架构解析

dsh 把 attachment 拆成两层:

- **`attachment`(纯几何/类型层)**:`ImageMediaType = image/png|jpeg|webp|gif`;`ImageAttachmentRef { attachmentId: "sha256:<hex64>", mediaType, bytes, width, height, name?, originalDimensions? }`。`requestImageDimensions()` 是纯 aspect-preserving 投影,`request-image.ts` 从 digest 派生确定性 request variant id——**几何入元数据,请求投影纯推导,不重解码**。
- **`attachment-local`(实现层)**:content-addressed store(`objects/<2hex>/<sha256>` + hardlink 去重),原子发布(staging 文件 → hardlink → fsync objects dir;Windows 跳过目录 fsync),admission(magic 校验 + 解码→真实尺寸),normalization(总像素预算内降采样),read 路径复核 digest + 头部元数据(不 raster 解码)。隔离语义:REF_NOT_FOUND / CORRUPT / READ_FAILED 记日志,不弄坏整个请求。
- **默认限制**:20MB/image、20 images/message、200MB aggregate、64M pixels、8192 max dimension。

**优点**——不可变 + 原子发布 = 并发免费(一存 N 读);尺寸/像素预算在入口卡死(防滥用成本前置);几何投影无 I/O 请求快;hardlink 去重省盘。

**缺点(NonaCode 落地注意)**:① dsh 只做图片,通用文件/音视频需单独生命周期与提供方契约;② normalization 只降采样、不做格式换编码(provider 对格式支持不一);③ request-image 物化 variant = 拷一整个 decoded 位图,大图高峰内存;④ read 不重解码 → 头部元数据可信但像素抽查缺失(威胁模型低,可接受)。

### 5b 决策:完整 dsh 图片链路(Rust)

- **只做图片**。NonaCode 侧 text 附件(.txt/.md/.log)是「文本水印」不是「多模态负载」,无 provider 原生块也无几何——单独一个轻量 text path(提取纯文本进消息 content),正交于本项,不在 5b 范围。
- **存储**:AppDatabase `data_dir()/attachments` 下 content-addressed store。`AttachmentImageRef { sha256, mediaType, width, height }`。
- **不可信输入**:后端 `load_configuration` 的 `attachment_candidates` 目前是 `Vec::new()`(chat_composer/store.rs:114)——**前端传什么就是什么,`mime_type`/`size_bytes` 不可信**。因此 5b 的图片 must 由 Rust 侧在发送时主动 `fs::read` + magic 校验 + 解码真实尺寸,不信任传入元数据。
- **admission**:可接受媒体类型(magic 签名)+ 尺寸/像素/数量上限 + 自动超限样本降采样;合法文本/不支持的媒体**静默跳过**(模型本就看 file 内容,process 附件,不需显式标注)。
- **normalization**:解码 → 总像素预算内 aspect-preserving 降采样 → 编码回原 media type(`image` crate)。
- **request projection**:aspect-preserving 几何 + 确定性 variant id + 拒绝超限像素。
- **ProviderMessage 加 image_blocks**;`ProviderChunk` 不加新 variant(图片静默,无事件流,与 item 3 事件不变量兼容)。
- **隔离**:attachment 读失败记日志降级(不弄坏整个请求);差异只在「有图 vs 无图」,不产生错误 label/surface。

### 5c 决策:保留事实并入摘要 user 消息

`build_request_messages`(chat_streaming/store.rs:2280)的 SELECT 现在只取 `compacted_through_sequence, summary`,把 `retained_facts_json` 存了但不发。改为一并读出,解析 `Vec<String>`,在 `[Compacted conversation context]\n{summary}` user 消息下追加 `- fact` 行。独立 system 段不采用——事实是「对话上下文」不是「系统指令」,且并入摘要天然随摘要一起被同一次压缩生成,无需第二处查询。

## 依赖 / 成本

5b:一次 transcript schema 前向扩展(`#[serde(default)]`,旧 JSON 无 attachments 可解析)+ `image` crate 依赖 + 存储层 + 三 adapter 投影;5c:一次 SELECT 扩展 + 测试。不阻塞 5a 延后项的架构定稿。

## 落地(2026-08-30,已实现)

**5b 存储层(`services/attachment/`,新目录):** `AttachmentStore` 在 `data_dir()/attachments` 下 content-addressed 存对象(`objects/<2hex>/<sha256>`)。admission 不信任前端——`admit_file` 先按 `MAX_IMAGE_BYTES`(20MB)查字节数再读,`sniff_media_type` magic 校验 + `decode_image` 解码真实尺寸 + `normalize` 在 `MAX_TOTAL_PIXELS`(64M)/`MAX_DIMENSION`(8192)内 aspect-preserving 降采样,重编码回原 media type。原子发布(staging 写入 + fsync → rename → 目录 fsync,Windows 跳过),同 digest 跳过即 hardlink 去重。读路径复核 digest + 头部几何(不 raster 解码)。隔离:admission/读失败返回 `AttachmentError`,调用方丢弃该图不弄坏请求——`AttachmentError` 的 `Display` 只带代码自有 label(`NotFound`/`Corrupt`/`InvalidMedia`/`TooLarge`/`Io`),绝不含路径或 fs 细节。

**投影几何:** `request_image_dimensions` 两阶段 aspect-preserving 投影(先每边 ≤8192,再总像素预算内 sqrt 降采样),纯几何无 I/O。每消息图像数在 `resolve_image_blocks` 处 `.take(MAX_MESSAGE_IMAGES)`。

**5b 请求通路:** `PersistedChatMessage.attachments: Option<Vec<PersistedChatAttachment>>`(`serde(default, skip_serializing_if)`,旧 JSON 无附件可解析;transcript/store.rs 相应 `Serialize`)。composer `append_user_message_in_transaction` 收 `Vec<PersistedChatAttachment>`,写 segment JSON;`chat_streaming/store.rs` 的 `build_request_messages` 读回附件 → `AttachmentStore::read_image` → `ProviderMessage.image_blocks: Vec<ProviderImageBlock>`(协议无关的 `{ media_type, bytes }`)。三 adapter 投影:Anthropic `image` 块(base64 source)、OpenAI Completions `image_url` part、OpenAI Responses `input_image` part。`ProviderChunk` 不加新 variant——图片静默,与 item 3 事件不变量兼容。读取失败降级为「无图」,不产生错误 label/surface。

**5c 保留事实并入摘要:** `build_request_messages` 的 checkpoint SELECT 一并读出 `retained_facts_json`,`parse_retained_facts` 解析 `Vec<String>` 后以 `- fact` 行追加在 `[Compacted conversation context]\n{summary}` user 消息末尾(`retained_facts_section` helper;无事实时零输出,不改变消息形状)。

**验证:** 全量 `cargo test --lib` 727 通过;`clippy --all-targets` 净(新代码零警告,3 处历史警告保留);`tsc --noEmit` 净;`vitest` 全量通过(chatTranscriptMapper 新增附件透传用例,23/23)。

---

# 延后项 · 5a — mode → 自动模型路由

> 2026-08-30:5a 从第 5 项单领延后。这本质是「自动换模型路由」,不是「mode 生效」,牵动 request 面 / 循环结构 / 快照持久化,一旦定错返工很大。先做 5b / 5c,再回来定架构。

**用户愿景(2026-08-30,原话要点):**

> 「当时设置 mode 就是为了:用户一次对话过程中,能在不同阶段调用不同模型来操作。比如用户发消息贴了一段报错内容让我修 bug,模型先判断任务复杂程度,决定直接修复还是先规划;规划阶段不改代码,同时用顶尖模型保证规划整体质量;执行阶段换成执行力强、编码能力强又便宜好用的模型——照着文档修复,不需要太强模型也能完成;代码完成后是审查阶段,用重视安全、代码规范、代码效率及复用情况的模型检验审查,没问题才结束;需要在线查资料时用专精查询的模型保证资料真实性。这些流程切换对用户无感,全部自动完成切换。」

## 关键问题(待定)

- 阶段怎么划分(judge → 规划 → 执行 → 审查,查资料穿插)?
- judge 用什么判据决定任务复杂度 / 走哪条链路?
- 阶段间换模型时:`provider_request` / route / 工具集(plan 禁写)怎么变?
- 审查失败怎么办(回退重来?告警?)、查资料如何保证真实性?
- `mode_id` 从「面板上用户选一个」变成「路由策略」后,UI 与持久化如何改?
- 与现有 `start_response` 固定 `input.model_id`、`retry_response` 走 `resolve_default` 的冲突。

## 现状定位

- mode 校验、存进 `PersistedComposerModeId`、显示,但 `ProviderRequest.mode` 无消费者(`#[allow(dead_code)]`)
- 调用点硬传 `"agent"`(`chat_streaming/store.rs:2368`)
- `start_response` 固定 `input.model_id` 整轮一个模型;`retry_response` 走 `resolve_default`

## 依赖

5b(附件,路径提示+工具读取)与 5c(retained_facts 请求通路)完成后,重新评估 5a 与它们 + 第 1 项 agent 循环的接口。

---

# 第 6 项 · prompt caching 与 thinking

**成本与能力上限的优化。收益取决于第 1 项落地。**

## 问题

**没有 prompt caching。** Anthropic 的 `cache_control` 断点没设。编码场景系统提示词 + 文件上下文又大又稳定,正是缓存收益最高的场合,能省约 90% 输入成本。但**今天没有系统提示词,也就没有稳定前缀可缓存** —— 所以这项必须排在第 1 项之后。

**thinking 通路空置。** `PersistedAssistantSnapshot.thinking`、`ThinkingDelta` 事件、界面渲染都在,但没有适配器产出。Anthropic extended thinking 和推理模型对难题帮助很大,管道已经铺好。

定位:`anthropic_messages.rs:155`、`openai_completions.rs:143`、`chat_streaming/mod.rs:38`

## 决策(2026-08-31)

**6.1 缓存断点 —— 只在 Anthropic 设 `cache_control`,放在 system 之后。** dsh 本地验证:DeepSeek/OpenAI 是自动前缀缓存(服务端按请求前缀自动命中,无需断点),dsh 只做「缓存命中计数」;只有 Anthropic 需要显式 `cache_control` 断点。我们的请求面分层(1.6)是**稳定 system + 工具定义 + 稳定压缩摘要 + 易变消息历史**。缓存断点的目标是让**稳定前缀跨请求命中** —— system + 工具定义 + 摘要就是跨请求完全稳定的部分。放在 **system 之后**(Anthropic `system` 数组首块 `cache_control: ephemeral`)让断点前的一切(`tools`、`system`)一次写入缓存,后续请求命中;消息历史是易变的,断点之后不设。压缩会重写摘要,但摘要位于断点前、一旦重写缓存就失效重灌 —— 这是压缩本身不可避免的成本,不是断点位置的错。

**6.2 thinking 要落库。** 推理内容即使很长,也是用户对「模型为什么这么想」的唯一记录,重开对话后仍可见。落库通路沿用现有 `PersistedAssistantSnapshot.thinking`(已有字段),写入走 item 3 的窗口节流避碰第 3 项问题,`thinking` 与 `content` 同窗口 flush。参考 dsh:thinking → `reasoning-delta` 流式产出后落库。

**6.3 thinking 计为 output_tokens。** 推理 token 本来就计费且在 provider 的 `output_tokens` 里。预算模型按「输出总量」看即可,不单独建模。dsh 也把 reasoning 折进 output。不做单独的 thinking 计费维度(避免不必要的复杂度)。

## 依赖 / 成本

依赖第 1 项。中等成本。

## 实现方案

**6.1 Anthropic `cache_control` 断点:** `stream_body` 在 system 串上包一层数组,首块加 `cache_control: { "type": "ephemeral" }`(system 是稳定前缀,断点在其上让 tools 一并缓存)。OpenAI/DeepSeek 自动前缀缓存,无需显式断点。

**6.2 thinking 落库:** 三适配器解析 thinking 增量 → 新增 `ProviderChunk::ThinkingDelta(String)`,run_stream 累积进 live cell 的 `thinking`,随 item 3 窗口 flush 落库;事件发 `ThinkingDelta`。

**6.3 usage:** thinking 计入 `output_tokens`,不单设维度。

## 落地(2026-08-31,已实现)

**6.1 Anthropic `cache_control` 断点。** `anthropic_messages.rs::stream_body` 的 system 槽从纯字符串改为 `[{ "type": "text", "text": ..., "cache_control": { "type": "ephemeral" } }]`,在稳定前缀(system + 随后的 tools)之后设断点;同请求的后续请求命中缓存。OpenAI/DeepSeek 走自动前缀缓存,无需显式断点——零改动。

**6.2 thinking 通路。** 新增 `ProviderChunk::ThinkingDelta(String)`(provider_api/mod.rs)。三适配器解析:
- **Anthropic** `thinking_delta` 块(`delta.thinking`)
- **OpenAI Completions** `delta.reasoning_content`(DeepSeek 推理)
- **OpenAI Responses** `response.reasoning_summary_text.delta`

run_stream 的 `ThinkingDelta` 分支:**追加进 live cell 的 `thinking`、status 置 `Thinking`、随 item 3 窗口 flush 落库**(`WindowWrite` 加 `thinking` 字段,`update_window` 持久化,`flush_window` 与 on_chunk 同窗口携带)、发 `ThinkingDelta` 事件。前端 `thinking`/`ThinkingDelta` 契约早已存在,零前端改动。

**6.3 thinking 计费:** 推理 token 由 provider 计入 `output_tokens`,无需额外维度。usage 组装不变。

**测试:** cargo 730(新增三适配器 thinking 解析用例 + update_window 的 thinking 持久化断言)、vitest 全绿、tsc/clippy 仅 3 处历史警告。

---

# 第 7 项 · 请求面可视化

**数据层与第 1 项同期。开发者视图是临时的,从设计上就要能干净删掉。**

## 问题

**没有任何界面能看到实际发出去的请求。** 已确认 `requestPreview` / `inspectRequest` 这类东西一个都没有,transcript 面板只按 `role` 区分 user/assistant 渲染。

这正是本次审查的问题能长期潜伏的原因 —— 界面显示的对话内容,和真正的请求面之间没有任何对照途径:

| 问题 | 界面上看起来 | 实际 |
| --- | --- | --- |
| 附件被丢弃 | 附件显示正常,用户以为模型收到了 | 校验完即丢 |
| 系统提示词缺席 | 无从得知 | `None` |
| mode 空转 | 高亮着「plan」 | 请求里是 `"agent"` |
| `retained_facts` 不发 | 摘要显示正常 | 只发了 summary |

**这四条里任何一条,有了请求面视图都会当场暴露。** 这是独立于第 1 项的可观测性缺口。

## 形态

**7a. 数据层(永久)。** 一个映射后的领域类型(camelCase),描述这一轮实际发送了什么:system、tools、messages、附件是否进入。来源是 1.7 那个显式转换接缝的输出。

**7b. 开发者视图(临时,会删)。** 折叠面板显示请求的原始结构,给开发和调试用。

**7c. 用户视图(永久)。** 在助手消息旁标注「本轮携带:3 个文件、12 条历史、plan 模式」。**排在工具落地之后** —— 在有工具之前,「本轮携带什么」对最终用户没多少信息量。

## 可删除性设计

开发者视图会删,所以从一开始就不能长进业务里。五条约束:

**7.1 数据永久,视图临时。** 两个视图消费同一份数据:开发者视图铺开渲染,用户视图渲染摘要。**删掉开发者视图只删渲染代码,数据层原封不动。**

**7.2 一个目录 + 一个挂载点。** 全部代码在 `src/features/chat-request-inspector/`,AppShell 里只有一处条件渲染。删除 = 删目录 + 去挂载 + 清 i18n 键。

**7.3 禁止反向依赖。** 目录外任何代码不得 import 这个目录里的东西。它可以 import 领域类型,反向不行。**这条是真正防腐烂的那条** —— 一旦有别的模块依赖了它,删除就变成重构。

**7.4 不给它专用 IPC 命令。** 若开发者视图有自己的 Tauri 命令,删掉视图会在 Rust 侧留下死命令。它必须消费用户视图也要用的同一份载荷。

**7.5 用 `import.meta.env.DEV` 门控,不用 `RUNTIME_FEATURE_KEYS`。**

> `features` 是**每功能的数据源路由**(mock / tauri),不是 on/off 开关 —— 拿它当开关是误用。
> `import.meta.env` 目前在 `src` 里零使用,引入是新模式,但换来一个更强的保证:**生产构建里 Vite 直接把整块摇掉,代码从一开始就不在发布产物里**,将来删除纯粹是源码树清理,零发布风险。
> **代价:** 打包后的 app 里看不到它。若确实需要在发布版排查,再加设置开关 —— 但那就不再是「临时」的了,要重新考虑归属。

## guard 注意事项

`src/features/**` 被 hardcoding guard 判定为 UI 源码(`isUiSource`),两条规则会咬:

- `ipc-shaped-field-in-ui` —— 读 snake_case 字段会被拦。所以数据层**必须**是映射后的 camelCase 领域类型,不能原样透传 IPC 载荷。
- `business-collection-in-ui` —— 内联业务对象会被拦。渲染用的示例/占位数据要走 fixture。

这反过来印证了 7.1:**数据层必须是正规映射的永久资产**,不能因为「反正要删」就走捷径。

## 实现记录(2026-08-30)

> **7a 数据层(永久)已落地。** `PersistedAssistantSnapshot` 新增 `request_payload` 字段(`serde(default)` + `skip_serializing_if`,老数据兼容,与 `tool_calls` 同套路),类型为 `PersistedRequestPayload`:system 原文、mode、tools 概略(`name` / `description` / `hasSchema`,**不存全量 schema** —— 克制体积,不放大第 3 项写入)、每条消息概略(`role` / `contentExcerpt`(120 字符截断)/ `toolCallCount`)、`triggerExcerpt`。
> **映射**:`request_payload(&ProviderRequest, trigger_excerpt)`(chat_streaming/store.rs)从 1.7 那条转换接缝的输出构造;`update_request_payload` 读改写函数(仿 `upsert_tool_call`)在 run_stream loop 顶部每轮写入。`trigger_excerpt` 取自请求面末条消息(`build_request_messages` 把触发消息置末的不变量),只取内容。
> **透传**:DTO 原样 clone snapshot(`to_message_dto`),加字段后事件与读路径自动带出,零 DTO 改动、零新 IPC 命令。
>
> **7b 开发者视图(临时)已落地。** `src/features/chat-request-inspector/ChatRequestInspectorDevPanel.tsx`,AppShell workbench 顶部 `import.meta.env.DEV` 条件渲染(同时新增 `src/vite-env.d.ts` 提供 `vite/client` 类型,`import.meta.env` 在 src 首次使用)。消费同一份 `ChatMessage.requestPayload`,**无专用 IPC**;空态(老数据)显示「无请求面数据」。删除 = 删目录 + 去挂载 + 清 i18n。
>
> **7c 用户摘要(永久)已落地。** `ChatAssistantResponsePanel` footer 新增一行:「N 个工具 · M 条消息 · 模式」(`chat.assistant.requestSummary`,zh/en 一致),模式经 `requestMode.*` 键映射为本地化 label。有工具后即生效(工具数来自 `tools.length`)。
>
> **校验**:`ChatStreamingController.validateChatStreamingAssistantMessage` 新增 `requestPayloadIsValid`(可选,存在则校验形状)。
>
> **测试**:**Rust** 694 个(新增 request_payload 映射、excerpt 截断、update_request_payload 持久化 + 状态可选、transcript 形状 round-trip、老数据兼容);**TS** 2135 个全绿;hardcoding guard / security gate 通过。

## 依赖 / 成本

7a 与第 1 项同期(它给第 1 项验证手段);7b 紧随其后;7c 等工具落地。小到中等成本,但对第 1 项的开发速度有实质帮助 —— 接工具时能一眼看到工具定义有没有正确进请求。

---

# 未排期的观察

不构成独立工作项,但记录在此:

**队列间串行等待。** 每个队列项前后各做一次全量预算重算(`ensureChatContextReady` → `loadChatContextScope`)。正确,但把延迟串起来了 —— `AppShell.tsx:3437` / `:3458`。等第 3 项的节流落地后可以重新评估。

**token 估算是 `len() / 4`。** 对 ASCII 代码尚可。但注意 `history_tokens` 已经优先用真实 usage 作锚点(见下),所以这个估算只作用于最新几条消息,实际影响比看起来小。

---

# 做得好的地方

不是客套。**改造时要注意别改坏这几处。**

**协议归模型所有,单点穷尽匹配,无兜底。** `ProviderApis::stream` 是全库唯一的协议 match,加协议靠编译器强制注册,没有 OpenAI fallback —— 配置解析不出来就在开 socket 前失败。多数应用是硬编码 OpenAI 再打补丁,这里的抽象是对的。同一提供商下三个模型走三种协议有测试锁着(`provider_api/mod.rs:195`、测试 `:398`)。

> 第 2 项要改 `ProviderChunk::Done` 和 `stream()` 的返回类型,穷尽匹配会把所有需要同步的点报出来 —— 这是资产,不是阻碍。

**崩溃安全性极好。** 每个 delta 落全量快照,任意时刻杀进程数据库里都是完整内容。这正是第 3 项性能问题的另一面 —— 取舍本身合理,只是做得过头了,节流后仍能保住绝大部分收益。

**终态有保证,路由按请求冻结。** `run_stream` 一定写终态,不留悬挂的 `streaming` 记录;`RunReservation` / `RunCleanup` 用 RAII,panic 和关机都能清理;停止与自然完成的竞态通过共用 watch 通道正确收敛;重启有 `recover_in_flight` 把残留 `sending` 重置回 `queued`。

> 第 1 项的 agent 循环会让一个 run 持有作用域更久,`reserve_run` 的「同作用域单活跃」不变量要重新审视。

**预算锚定真实用量。** `history_tokens` 优先用最近一条带 usage 的助手消息的真实 token 数作基线,只对更新的消息做估算,而不是把所有估算值累加。比常见的纯字符估算准得多(`chat_context/store.rs:51`)。

**密钥卫生与作用域授权到位。** URL、请求头、请求体、chunk 内容一律不记日志;HTTP 错误体不透传,只提取并清洗出 `error.code` 这类 code-owned 标记;凭据不进错误文本。工作区授权拿的是数据库里的活跃路径而非客户端传的字符串,再做规范化比对(`provider_http.rs:14`、`commands/workspace_scope.rs:9`)。

**前端前缀单调性校验是真在查不变量。** 新内容必须以旧内容为前缀、runId / attempt 不变、usage 不倒退,能在渲染出乱码之前抓住后端 bug。Anthropic 适配器里记住 `last_input_tokens` 保持 usage 单调那处,说明是踩过真实 provider 怪癖后改的(`ChatStreamingController.ts:145`、`anthropic_messages.rs:59`)。

---

# 附注

行号对应 `f0ea27b`。以下结论经过额外核实,不是推测:

- 附件:`PersistedChatMessage` 确认无承载字段
- `retained_facts`:确认写入路径存在而读取路径未取
- `openai_responses.rs:174`:确认已把 `response.incomplete` 当错误处理,与另两个适配器不一致

**本文档随讨论更新。** 每项的「待定」定下来后,把结论写回该项,状态表同步。
