# 模型调用链路审查

> 审查日期 2026-08-29 · 基线 `dc1fb30` · 范围 `chat_streaming` / `provider_api` / `chat_context`

## 结论

流式机制、协作式取消、崩溃安全的持久化都做得扎实。**但发给模型的请求内容,对编码场景来说几乎是空的。**

所以现在制约准确率的不是这段代码写得好不好,而是它没送出去什么。工具、系统提示词、附件、模式全部缺席 —— 基础设施都已建好,缺的是把它们接进请求的组装层。

---

## 1. 今天实际发出去的请求

`ProviderRequest` 只有三个字段,其中 `mode` 标了 `#[allow(dead_code)]`。一次真实调用的完整请求面:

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

已建好但未接入请求的能力:

| 缺失字段 | 现状 |
| --- | --- |
| `tools` | `skill_library` 4492 行、`mcp_server` 3364 行、`system_tools`、`execution_policy` 全部就绪 |
| `system` | 预算侧已为它保留 720 token(`SYSTEM_SOURCE_TOKENS`) |
| `attachments` | composer 完整校验后丢弃,transcript 无字段承载 |
| `retained_facts` | checkpoint 表已写入,构建请求时不读 |
| `thinking` / `reasoning` | 事件类型、快照字段、界面渲染都在,无适配器产出 |

请求面由 `build_request_messages`(`chat_streaming/store.rs:1171`)构建,`system` 与 `mode` 在 `start_response` 和 `retry_response` 两处均为字面量。

---

## 2. 准确率:请求里缺的东西

按对编码场景的严重程度排序。前两条是根本性的,其余是它们的下游。

### 2.1 没有工具 —— 根本性

模型只能输出文本,不能读文件、不能跑命令、不能搜索。它对代码库一无所知,只能根据用户手打进去的内容猜。

15 种事件类型里 6 种工具相关的永远不会触发,`decide_tool_call` 恒返回 not found,适配器只解析文本增量和 usage。这决定了当前形态:**一个恰好开在文件树旁边的聊天窗口,还不是编码 agent。**

定位:`chat_streaming/store.rs:559`、`chat_streaming/mod.rs:14`

### 2.2 没有系统提示词 —— 根本性

模型不知道有哪些工具、工作区长什么样、项目用什么技术栈和约定、操作系统和 shell 是什么、用户说中文。

有个细节说明这是遗漏而非设计:预算模型里 `SYSTEM_SOURCE_TOKENS = 720`,已经为系统提示词预留了额度。**预算侧假设它存在,请求侧没有。**

定位:`chat_context/mod.rs:324`、`chat_streaming/store.rs:270` 与 `:486`(两处 `system: None`)

### 2.3 agent / plan / ask 三个模式完全不起作用 —— 高

模式会校验、会存进 transcript、会显示在界面上,但 `ProviderRequest.mode` 没有任何消费者,两个调用点都硬传 `"agent"`。

对编码工具来说「先规划再动手」和「直接改」是核心区分,现在选了等于没选。

定位:`provider_api/mod.rs:87`、`chat_streaming/store.rs:270` 与 `:486`

### 2.4 附件被彻底丢弃 —— 高

`chat_composer/store.rs:315` 认真校验了附件数量、大小、id 去重,但 `transcript/store.rs` 里一次都没出现 attachment —— `PersistedChatMessage` 根本没有附件字段。

所以附件校验完就没了,既不落库也不进请求。**用户拖一个文件进去,模型什么都收不到。**

### 2.5 压缩丢的正好是编码最需要的信息 —— 中

摘要是一段 prose,以 `role: "user"` 加 `[Compacted conversation context]` 前缀塞在最前面。编码对话跨压缩后真正需要保住的是精确的文件路径、符号名、之前改过的 diff,散文摘要留不住这些。

`chat_context_checkpoint` 表里有 `retained_facts_json` 并且会写入,但构建请求的 SELECT 只取 `compacted_through_sequence, summary` —— **结构化事实存了但不发**。这个坑已经挖好一半,补上成本不高。

定位:`chat_streaming/store.rs:1197`(SELECT)、`:1218`(拼摘要)

---

## 3. 效率:每个 token 重写整段对话

这是效率轴上最该先修的一处。`run_stream` 收到每一个文本增量都会走完整套流程:

1. 锁 mutex → BEGIN
2. SELECT **整个** `messages_json`
3. serde 解析**整个**数组
4. 改一条消息的 content
5. 序列化**整个**数组
6. 写回**整个** blob → COMMIT
7. **再锁一次** → SELECT → **再解析整个数组**(`read_one_message`,只为拼事件 DTO)

单个 delta 的代价是 **2 次全量解析 + 1 次全量序列化 + 1 次全表 blob 写入 + 2 次加锁**,且与对话总长度成正比。整个响应是 **O(token 数 × 对话体积)**。

具体一点:50 条消息、`messages_json` 100KB、这次回答吐 2000 token,那就是约 **200MB 的 JSON 序列化和 200MB 的 SQLite 写入**,只为了一个回答。编码场景对话又长、回答又长,正好落在最差的象限。

更麻烦的是这些操作全挤在同一个 `Arc<Mutex<Connection>>` 上,而 transcript 读取和上下文预算计算用的是同一把锁。**流式写回会直接卡住界面自己的读取。**

### 改造方向(不用动数据模型)

增量在内存里累积,按时间(100–200ms)或字节数节流落库,终态强制刷一次;事件 DTO 直接用内存里的快照拼,不要回读数据库。崩溃恢复最多丢一个节流窗口的内容,而终态一定是完整的。

前端是同一个形状的问题:每个事件都 `cloneChatMessage` 全量克隆、`startsWith` 全量比对,然后 `setLiveAssistantMessage` 触发一次 React 重渲染,没有批处理。也是 O(n²),量级比后端小但同样值得节流。

---

## 4. 静默截断

对聊天应用是小瑕疵,对编码工具是实打实的危险。

`max_tokens` 是硬编码的,而两个适配器都**不解码终止原因**:

| 适配器 | `max_tokens` | 终止原因处理 | 位置 |
| --- | --- | --- | --- |
| Anthropic Messages | 流式 4096 / 非流式 1024 | `message_delta` 只取 usage,`stop_reason` 直接忽略 | `anthropic_messages.rs:158` / `:119` |
| OpenAI Completions | 不传,用服务端默认 | 注释原文:`finish_reason without content is a no-op here` | `openai_completions.rs:143` / `:185` |

后果是:一次因为撞到 4096 上限而被截断的回答,和一次正常完成的回答,**在数据库和界面上完全一样** —— 状态 `completed`,没有任何警告。

一个大文件重构或者多文件改动很容易超过 4096。而**截断的代码看起来就像写完的代码**,用户直接拷走就用。

**最小修法:** 解码 `stop_reason` / `finish_reason`,把 `max_tokens` 变成模型配置项(`provider_model_settings` 已经有 `context_window`,加个输出上限是同一处),终态带上截断标记让界面能提示。

---

## 5. 其余具体问题

| 问题 | 影响 | 位置 |
| --- | --- | --- |
| **请求无任何超时** | `provider_client` 明确支持超时参数,流式调用传的是 `None` —— 无连接超时、无读取超时。连上后服务端静默就永久挂起;因为 `reserve_run` 拒绝同作用域第二个响应,这个对话会一直被占着。用户还能手动停止,但没有自动恢复,也无法区分「模型在想」和「连接已死」 | `provider_api/mod.rs:47` |
| **瞬时故障不重试** | 429 / 503 / 连接中断直接判 `failed`,无退避、不读 `Retry-After`。代码里出现的 "retry" 全指用户手动重试。长上下文会话遇到一次 429,就要全量重新灌一遍输入 token | `chat_streaming/store.rs:924` |
| **重试会换模型** | 用当前默认模型而非失败那次的模型。注释理由成立(避免卡在已下架或已禁用的模型上),但用户特意选的模型被静默换掉同样意外。更合适的是显式 fallback 链 | `chat_streaming/store.rs:441` |
| **没有 prompt caching** | Anthropic 的 `cache_control` 断点没设。编码场景系统提示词 + 文件上下文又大又稳定,正是缓存收益最高的场合,能省约 90% 输入成本 | `anthropic_messages.rs:155`、`openai_completions.rs:143` |
| **thinking 通路空置** | `PersistedAssistantSnapshot.thinking`、`ThinkingDelta` 事件、界面渲染都在,但没有适配器产出。Anthropic extended thinking 和推理模型对难题帮助很大,管道已经铺好 | `chat_streaming/mod.rs:38` |
| **队列间串行等待** | 每个队列项前后各做一次全量预算重算(`ensureChatContextReady` → `loadChatContextScope`)。正确,但把延迟串起来了 | `AppShell.tsx:3437` / `:3458` |

---

## 6. 确实做得好的地方

这部分不是客套。有几处比多数同类实现讲究,改造时要注意别改坏。

**协议归模型所有,单点穷尽匹配,无兜底。** `ProviderApis::stream` 是全库唯一的协议 match,加协议靠编译器强制注册,而且没有 OpenAI fallback —— 配置解析不出来就在开 socket 前失败。多数应用是硬编码 OpenAI 再往上打补丁,这里的抽象是对的。同一提供商下三个模型走三种协议有测试锁着(`provider_api/mod.rs:195`、测试 `:398`)。

**崩溃安全性极好。** 每个 delta 落全量快照,任意时刻杀进程数据库里都是完整内容。这其实是第 3 节性能问题的另一面 —— 取舍本身合理,只是做得过头了,节流后仍能保住绝大部分收益(`chat_streaming/store.rs:770`)。

**终态有保证,路由按请求冻结。** `run_stream` 一定写终态,不会留下悬挂的 `streaming` 记录;`RunReservation` / `RunCleanup` 用 RAII,panic 和关机都能清理;停止与自然完成的竞态通过共用 watch 通道正确收敛;重启还有 `recover_in_flight` 把残留 `sending` 重置回 `queued`。流跑到一半改配置只影响下一次请求。

**预算锚定真实用量。** `history_tokens` 优先用最近一条带 usage 的助手消息的真实 token 数作为基线,只对更新的消息做估算,而不是把所有估算值累加。这比常见的纯字符估算准得多(`chat_context/store.rs:51`)。

**密钥卫生与作用域授权到位。** URL、请求头、请求体、chunk 内容一律不记日志;HTTP 错误体不透传,只提取并清洗出 `error.code` 这类 code-owned 标记;凭据不进错误文本。工作区授权拿的是数据库里的活跃路径而非客户端传的字符串,再做规范化比对(`provider_http.rs:14`、`commands/workspace_scope.rs:9`)。

**前端前缀单调性校验是真的在查不变量。** 新内容必须以旧内容为前缀、runId / attempt 不变、usage 不倒退,能在渲染出乱码之前抓住后端 bug。Anthropic 适配器里记住 `last_input_tokens` 保持 usage 单调那处,说明是踩过真实 provider 怪癖后改的(`ChatStreamingController.ts:145`、`anthropic_messages.rs:59`)。

---

## 7. 排期

按「每单位改动带来的实际可用性提升」排序。这是真实的依赖顺序 —— 第 6 项建立在第 1 项之后才有意义。

| # | 事项 | 成本 |
| --- | --- | --- |
| 1 | **系统提示词 + 工具定义接进 `ProviderRequest`** —— 决定它是不是 agent,其他都是这个的下游。基础设施已经建好,缺的是组装层 | 大 · 需设计 |
| 2 | **解码终止原因 + `max_tokens` 可配** —— 消除静默截断。改动小,但避免的是「用户拿到半截代码」这类实质损害。自包含,不依赖第 1 项 | 小 · 可立即动手 |
| 3 | **流式落库节流** —— 长对话下的体感差异会很明显,顺带缓解界面卡顿。同样自包含 | 中 · 可立即动手 |
| 4 | **超时 + 退避重试** —— 从「卡住只能手动救」变成能自愈。`provider_client` 已有 timeout 形参,接上即可 | 中 |
| 5 | **让 mode 真正影响请求;`retained_facts` 进请求** —— 都是半成品补完。mode 的语义需要和第 1 项的系统提示词一起定 | 小 · 依赖 1 |
| 6 | **prompt caching 与 thinking** —— 成本和能力上限的优化。缓存收益取决于有一个又大又稳定的前缀,所以要等第 1 项落地 | 中 · 依赖 1 |

---

## 附注

行号对应 `dc1fb30`。附件与 `retained_facts` 两条结论经过额外核实:前者确认 `PersistedChatMessage` 无承载字段,后者确认写入路径存在而读取路径未取。

另有一项与本链路无关但同批的遗留:`pnpm build` 在 hardcoding guard 处失败(`MockChatComposerService.ts:88`,`business-object-in-mock`),来自进行中的 `preview` 字段改动。
