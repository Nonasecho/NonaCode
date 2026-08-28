# NonaCode 模型级协议路由改造计划

> 状态：**已实施完成（2026-08-28）**。实施内容覆盖本计划全部阶段；验收标准逐条达成。
>
> DSH / pi-ai 仅作为设计参考：借鉴其“协议属于模型、模型目录提供已知协议、由集中 API 映射选择实现”的思路；本项目不修改 DSH 或 pi-ai。

## 1. 背景与当前问题

NonaCode 当前把协议放在 Provider 上：

- `ProviderDefinition.protocol` 决定该 Provider 下所有模型走哪一种 wire protocol；
- streaming 与上下文压缩分别读取 `provider.protocol`，各自选择 OpenAI Completions、OpenAI Responses 或 Anthropic Messages 实现；
- 未识别的协议存在回退到 OpenAI Completions 的路径；
- 前端在 Provider 表单选择协议，模型本身不保存协议；
- 数据库迁移 `027_model_protocol_override.sql` 虽然已经给 `provider_model_model` 增加了可空 `protocol`，但 store、IPC、表单和推理链路都没有读写它。设置保存时模型会被删除再插入，因此该列即使有值也会丢失。

这使同一个基础地址和 API key 无法安全地承载不同协议的模型，也会让协议错误直到网络请求阶段才暴露。

目标是把协议所有权从 Provider 完整迁移到模型：Provider 的传输连接信息只提供共享的 API 根地址和凭据；每个已保存模型都具有明确协议。已知模型可由版本化模型目录自动预填，目录无法识别时才要求用户手动选择。同一 Provider 下可以同时存在三类模型：

- `openai-completions`
- `openai-responses`
- `anthropic-messages`

Provider 仍保留 `id`、显示名称等管理元数据，但不再具有协议字段或默认协议。

## 2. DSH 参考结论与 NonaCode 对应设计

DSH 使用 pi-ai 时，模型描述符携带 `model.api`。DSH 的已知模型协议不是由 `/models` 探测，而是通过 Provider id 和 model id 在 pi-ai 内置目录中精确查得；复用 pi-ai 原生 catalog Provider 时，再由 pi-ai 按 `model.api` 选择 API 实现。

当前 DSH 的实际解析还包括一层同协议目录回退：如果某个已知 Provider 目录下所有模型使用同一 API，目录外的新模型可以采用该共同 API；若 Provider 目录本身混用多种 API，未知模型仍必须显式配置。NonaCode 借鉴这套目录解析，但将结果作为**可见、可修改、保存时物化到模型的预填值**，而不是永久运行时继承：

| DSH / pi-ai 思路 | NonaCode 落地方式 |
| --- | --- |
| 协议保存在模型描述符 | `ProviderModelDefinition.protocol: ModelProtocol` |
| Provider id + model id 精确查目录 | 版本化的最小协议目录提供模型表单预填值 |
| 同协议 Provider 目录可给未知模型共同 API | 仅作为带来源标记的可修改建议，不写成 Provider 默认协议 |
| 一个 Provider 可注册多种 API 实现 | Rust `provider_api` 模块集中持有三种现有 adapter |
| 按 `model.api` 查 API map | 按 `ResolvedModelRoute.protocol` 做一次穷尽 enum 分发 |
| map 中没有实现时 fail closed | 非法、缺失或未实现的协议在发起网络请求前报错 |
| `/models` 不探测协议 | listing 只返回候选，协议由本地目录解析或用户选择 |

NonaCode 的推理运行时不引入 pi-ai，也不照搬 `Partial<Record<Api, ProviderStreams>>`。Rust enum 的穷尽匹配就是本项目的“API map”等价物，并且更符合现有代码结构。pi-ai 只作为开发期模型目录的数据来源，应用运行时消费裁剪后的静态目录，不加载其 Provider SDK。

### 2.1 参考基线与取舍

本计划核对的基线是 `deepseek-ai/deepseek-harness@cd5ef814` 与其锁定的 `@earendil-works/pi-ai@0.84.2`：

- DSH [catalog provider/model 精确索引](https://github.com/deepseek-ai/deepseek-harness/blob/cd5ef8148158c3a752a658978873241fdf8e2bbc/packages/llm/llm-pi-ai/src/catalog.ts#L151-L190)；
- DSH [模型 API 解析及同目录共同 API](https://github.com/deepseek-ai/deepseek-harness/blob/cd5ef8148158c3a752a658978873241fdf8e2bbc/packages/llm/llm-pi-ai/src/catalog.ts#L623-L635)；
- DSH [最终解析优先级与未知模型报错](https://github.com/deepseek-ai/deepseek-harness/blob/cd5ef8148158c3a752a658978873241fdf8e2bbc/packages/llm/llm-pi-ai/src/catalog.ts#L848-L895)；
- DSH [discovery 只返回 id/name/capacity](https://github.com/deepseek-ai/deepseek-harness/blob/cd5ef8148158c3a752a658978873241fdf8e2bbc/packages/llm/llm-pi-ai/src/discovery.ts#L195-L231)；
- pi-ai [`createProvider()` 按 `model.api` 选择实现](https://github.com/earendil-works/pi/blob/914cf1472e715297caa30db4b9535d534a9eb718/packages/ai/src/models.ts#L739-L792)。

需要准确区分：当前 DSH 的显式 `route.api` 是整条 route 覆盖，模型 profile / override 并不支持逐模型修改 API；自定义 route 仍主要是单协议。NonaCode 不搬这部分，因为本项目要求 Provider 没有协议并允许同一地址下模型混用协议。NonaCode 搬的是模型目录与精确解析规则，再结合本项目的模型级持久化和 Rust 集中 adapter 分发完成改进。

这套做法的收益是大多数已知模型无需用户理解协议、目录变化可审查、未知模型仍能手动接入；代价是目录有版本滞后，网关可能用不同于官方目录的协议，因此 suggestion 必须可见、可覆盖且在保存后固定，不能把目录当成永远正确的运行时真相。

## 3. 已确定的产品与架构决策

1. **协议属于模型。** 每个已保存、可调用的模型都必须有合法 `protocol`。
2. **Provider 不再有协议。** Rust domain、SQLite、Tauri IPC、TypeScript domain、表单和导入导出都删除 Provider `protocol`。
3. **不兼容旧 Provider 协议。** 不继承、不复制、不回退到 `provider.protocol`，旧导入数据出现该字段时明确拒绝。
4. **已知模型优先使用目录。** 按确定性的 Provider id + model id 精确命中目录；NonaCode 自定义 Provider 还可使用“全目录相同 model id 的协议一致”结果。目录建议在表单中可见并可覆盖。
5. **无法可靠解析时才手动选择。** 没有目录命中、命中存在冲突或目录 API 不在 NonaCode 支持范围时，协议为空且不能提交。
6. **一个 Provider 共享一套连接信息。** 同一 Provider 下所有模型共享 API 根地址、凭据和代理设置，仅由模型协议选择请求格式、endpoint 和响应解析器。
7. **集中分发且失败关闭。** store、command 和各业务消费者不得各写一套协议 `match`，也不得存在 `_ => OpenAi` 一类默认分支。
8. **本期支持范围不扩张。** 只接入项目已经存在的三种 adapter；不在本任务内增加新协议、自动探测或工具调用协议。
9. **目录不参与运行时继承。** 保存时将最终协议显式写入 `model.protocol`；目录升级不会静默改变已有模型，Provider 也不会获得派生默认协议。

## 4. 数据模型与迁移

### 4.1 最终模型

Rust 和 TypeScript 使用同一组语义：

```rust
enum ModelProtocol {
    OpenAiCompletions,
    OpenAiResponses,
    AnthropicMessages,
}

struct ProviderDefinition {
    // id、display_name、base_url、credential 等现有字段
    // 不再包含 protocol
}

struct ProviderModelDefinition {
    // 现有字段
    protocol: ModelProtocol,
}
```

SQLite 最终约束：

- `provider_model_provider` 不含 `protocol`；
- `provider_model_model.protocol` 为 `TEXT NOT NULL`；
- CHECK 只允许上述三种稳定序列化值；
- 默认模型必须引用仍然存在且协议有效的模型。

### 4.2 新增迁移 028

保留历史迁移 023、025、027，不回写已经发布的迁移；新增 `028_model_owned_protocol.sql` 重建相关表，形成最终 schema：

1. 重建 Provider 表并删除 `protocol` 列；
2. 重建模型表，将 `protocol` 改为必填并保留合法显式值；
3. 对 `model.protocol IS NULL` 的旧模型调用固定版本目录解析器：精确命中或得到无冲突的目录建议时，将结果物化到模型；
4. **不得使用** `COALESCE(model.protocol, provider.protocol)`，也不得把 Provider 旧值批量复制给模型；
5. 目录也无法解析的旧模型被移除，对应默认模型引用同时清空；Provider、基础地址和凭据仍保留，用户可重新发现/添加模型并选择协议；
6. 由于回填需要读取生成目录，迁移 028 使用 `M::up_with_hook`（或仓库等价 hook）执行确定性回填与表重建，不在 SQL 中手写一份会漂移的模型清单；
7. 更新 migration registry、最新 schema 版本、recovery schema 与 migration 测试。

该迁移仍然不兼容旧 Provider 协议：旧值完全不参与决策。它只用与新建模型相同的 DSH 式目录规则挽救可以确定分类的模型；无法分类的数据要求用户确认。设置页应能在迁移后正常打开，而不是让应用因旧模型缺少协议而无法启动。

## 5. Provider 设置后端

主要范围：`src-tauri/src/services/provider_model_settings/store.rs` 及对应 command / test。

### 5.1 类型与 mutation

- 从 `ProviderDefinition`、`UpdateProvider`、`ProviderDraft` 删除 `protocol`；
- 给 `ProviderModelDefinition`、`ModelDraft` 和模型 upsert mutation 增加必填 `protocol: ModelProtocol`；
- Provider 的 SELECT / INSERT / UPDATE 不再读取或写入协议；
- 模型 SELECT / INSERT 必须完整 round-trip 协议；
- snapshot validation 在模型层校验协议，不再校验 Provider 协议；
- 删除任何缺省为 `openai-completions` 的处理。

`ModelProtocol` 应集中定义并负责：

- SQLite 字符串解析与编码；
- serde / Tauri 序列化；
- 可供 adapter 分发使用的穷尽枚举。

不要让 store 在各处继续传递无类型的协议字符串。

### 5.2 导入导出

采用新的、非兼容 Provider 配置契约，并允许模型使用目录物化：

- Provider 对象出现 `protocol`：拒绝导入，并指出该字段已删除；
- 模型显式提供合法 `protocol`：以用户值为准；
- 模型缺少 `protocol`：按同一目录规则解析并在写入前物化；无法解析时拒绝导入，并定位 Provider id、model id 和缺失字段；
- 任一模型协议非法：拒绝导入；
- 导出只在每个模型上写协议；
- 不提供 Provider 协议 alias、默认值或静默迁移。

## 6. 统一 Rust Provider API 层

当前 streaming adapter 位于 `chat_streaming/provider`，而上下文压缩在 `chat_context/store.rs` 中又实现了一套非流式请求和协议分支。应将协议相关能力提升为共享服务，例如：

```text
src-tauri/src/services/provider_api/
  mod.rs
  openai_completions.rs
  openai_responses.rs
  anthropic_messages.rs
```

核心边界建议为：

```rust
struct ResolvedModelRoute {
    provider_id: String,
    model_id: String,
    base_url: String,
    protocol: ModelProtocol,
    // 凭据引用、代理等调用所需快照
}

struct ProviderApis;

impl ProviderApis {
    async fn stream(route: &ResolvedModelRoute, request: ProviderRequest, ...);
    async fn complete(route: &ResolvedModelRoute, request: ProviderRequest, ...);
}
```

实现要求：

- `stream` 与 `complete` 都只在这一层对 `ModelProtocol` 做穷尽分发；
- 复用现有 `stream_openai`、`stream_responses`、`stream_anthropic` 及其 body、header、parser 逻辑，不为了模仿 pi-ai 引入额外 Provider 抽象或动态 trait；
- 三种 adapter 共享 `ResolvedModelRoute` 中的 Provider 地址、凭据和代理；
- 未注册实现属于配置/内部错误，必须在网络请求前失败；
- 日志与用户错误包含安全的 Provider/model/protocol 上下文，但不得包含 API key；
- 后续新增非流式推理消费者必须调用此层，不得再复制协议分支。

## 7. Base URL 契约

混合协议 Provider 不能把完整推理 endpoint 当作基础地址。例如把 `.../chat/completions` 保存为 base URL 后，再调用 Responses 模型会错误拼成 `.../chat/completions/responses`。

因此新的输入契约是 **API 根地址**：

- OpenAI-compatible gateway 示例：`https://gateway.example.com/v1`；
- Anthropic 官方根地址示例：`https://api.anthropic.com`；
- 每个协议 adapter 自己追加 `/chat/completions`、`/responses` 或 Anthropic Messages endpoint；
- Provider 设置保存时拒绝已知完整 endpoint 后缀，如 `/chat/completions`、`/responses`、`/messages`，并提示输入根地址；
- 同一根地址必须实际支持该 Provider 下用户选择的所有模型协议。系统不通过探测替用户保证这一点。

## 8. 推理链路接入

### 8.1 Chat streaming

现有 `chat_streaming/store.rs` 解析 Provider 时只用 `.any(...)` 确认模型存在，然后读取 `provider.protocol`。改为：

1. 在同一个 settings snapshot 中用 `.find(...)` 取得被调用的确切模型；
2. 从该模型读取必填 `model.protocol`；
3. 组装 `ResolvedModelRoute`；
4. 通过 `ProviderApis::stream` 调用；
5. 删除 `ProviderAdapterKind` 的默认 OpenAI 回退及 store 内协议 `match`。

一次请求开始后冻结 route snapshot；请求进行中修改模型协议，只影响下一次请求。

### 8.2 上下文压缩

`chat_context/store.rs` 的 `non_streaming_complete` 不再读取 `provider.protocol` 或自己构造三类请求，改用相同的模型解析与 `ProviderApis::complete`。

压缩现有的文本兜底需要区分失败类型：

- 网络中断、上游暂时不可用等运行时错误可保留当前降级行为；
- 缺模型协议、协议非法、adapter 未注册、基础地址无效等配置错误必须暴露，不能被“压缩失败后使用固定文本”静默吞掉。

### 8.3 Retry 与后续消费者

保持当前产品语义：retry 开始时重新解析**当前默认模型**及其当前协议，然后在该次 retry 内冻结 route；不把本任务扩大成“重试原请求模型”的行为变更。

当前项目没有真实的模型 session-title 推理和完整 tool-call 请求链路，因此本期不虚构相应改造。未来这些能力接入模型调用时，必须复用 `ProviderApis`。

## 9. 模型发现

### 9.1 引入 DSH 式模型协议目录

NonaCode 当前没有可信协议目录，不能拿测试 fixture 或旧 Provider 协议冒充。新增版本化生成目录，以 DSH 当前使用的 pi-ai builtin providers/models 为上游数据源：

```text
scripts/generate-model-protocol-catalog.mjs
resources/model-protocol-catalog/v1-pi-ai-0.84.2.generated.json
src-tauri/src/model_protocol_catalog.rs
```

生成与消费规则：

- 以 DSH 已核对基线 `deepseek-harness@cd5ef814` 使用的 `@earendil-works/pi-ai@0.84.2` 起步，作为仅供生成器使用的开发期依赖；生成脚本从其 `providers/all` 读取 Provider id、model id 和 `model.api`；
- 生成文件记录 source package/version、生成器 schema version、内容摘要和目录内容，不在手写 TS/Rust 常量中复制大目录；
- 目录文件采用 append-only 版本管理：升级 pi-ai 时新增 `v2...json`，不覆盖或删除 v1；应用设置流程使用当前目录版本，已经发布的 migration 永久引用当时的目录快照；
- 应用运行时不加载 pi-ai SDK；Rust 根模块使用 `include_str!` 嵌入生成 JSON，供 `db::migrations` 与 `services` 共同调用，避免数据库层反向依赖 settings service，也避免给桌面运行时引入 Node、OpenAI/Anthropic SDK 或 sidecar；
- CI 执行生成器并检查 `git diff --exit-code`，目录升级必须经过显式依赖升级、生成和 review；
- 保留上游原始 API 字符串用于冲突判断，只有 NonaCode 支持的三种协议能成为建议；
- 补充 pi-ai MIT license / 数据来源归属文件。

目录解析器是 Rust 根 domain 的共享纯函数。导入、模型发现和手工添加使用当前版本；迁移调用同一算法但显式传入该迁移锁定的目录快照：

```rust
fn suggest_model_protocol(
    catalog: &ModelProtocolCatalog,
    provider_id: &str,
    model_id: &str,
) -> Option<ModelProtocolSuggestion>;
```

解析优先级：

1. **Provider + model 精确命中**：按目录原始 id、区分大小写匹配，且 API 为 NonaCode 已支持协议，返回 `provider-model-exact`；
2. **Provider 目录单协议建议**：Provider id 能精确命中目录、model id 未命中，且该 Provider 目录全部模型只有一个受支持 API 时，沿用 DSH `sharedCatalogApi()` 思路返回 `provider-catalog-uniform`；
3. **全目录 model 共识**：仅当 Provider id 没有目录条目（典型为用户自定义中转 Provider）时启用。若 model id 在全目录精确匹配的所有记录都指向同一个受支持协议，返回 `global-model-consensus`；
4. 其余情况返回无建议，由用户选择。

严格禁止模型名/label、大小写归一化、前缀、正则、模型 family 或 base URL 猜测。全局相同 model id 只要存在协议冲突或上游 API 不受支持，就不能给建议。

### 9.2 Discovery 契约

发现请求继续只需要 Provider id、API 根地址和凭据。`/models` 原始响应仍只负责模型 id、名称和容量；Rust 在解析 listing 后用本地目录另行补充：

```ts
interface ModelProtocolSuggestion {
  protocol: ModelProtocol;
  source: 'provider-model-exact' | 'global-model-consensus' | 'provider-catalog-uniform';
  catalogVersion: string;
}

interface ProviderModelDiscoveryCandidate {
  // 现有字段
  protocolSuggestion: ModelProtocolSuggestion | null;
}
```

行为规则：

1. 对支持模型列表的 OpenAI-compatible gateway，尽力执行固定的 `/models` listing 请求；
2. 删除根据 Provider id 猜 Anthropic header 或 discovery endpoint 的协议启发式逻辑；
3. listing 失败时允许用户手工录入模型，并通过单独的 protocol suggestion command 查询目录；
4. listing 成功本身不证明推理协议，suggestion 的来源必须明确标为本地目录；
5. 有 suggestion 时自动预选并允许用户修改；无 suggestion 时保持空值并要求用户选择；
6. 采用/保存时始终把最终选择写入 `model.protocol`，不保存“跟随目录”状态。

## 10. TypeScript domain、IPC 与 mock

主要范围：

- `src/domain/providerModelSettings.ts`
- `src/domain/providerModelSettingsForm.ts`
- `src/adapters/tauri/ipc/providerModelSettings.ts`
- `src/adapters/tauri/providerModelSettingsMapper.ts`
- `src/adapters/tauri/TauriProviderModelSettingsService.ts`
- `src/adapters/mock/MockProviderModelStore.ts`

改造内容：

- 将 `ProviderProtocol` / `PROVIDER_PROTOCOLS` 重命名为语义准确的 `ModelProtocol` / `MODEL_PROTOCOLS`；
- 从 Provider、Provider draft、create/update Provider input 和 DTO 删除协议；
- 给 model、model draft、upsert model input 和 DTO 增加必填协议；
- 增加 `ModelProtocolSuggestion`，并给 discovery candidate DTO 增加可空 `protocolSuggestion`；mapper 对 protocol、source 和 catalogVersion 做闭式校验；
- `emptyModelDraft()` 的协议初始值为表单态空值，不预设 Completions；
- `modelDraftFromDiscoveryCandidate()` 使用目录 suggestion 预填协议；没有 suggestion 才保持空值；
- domain validation 在保存模型时要求合法协议；
- mapper 对后端缺失/非法 model protocol fail closed，不补默认值；
- `toggleModelMutation`、clone、mock、fixture、导入导出均保留模型协议；
- mock 读取同一个生成 JSON，并通过共享 conformance cases 实现相同的目录解析与 suggestion DTO；它和真实 Tauri service 使用相同的非兼容规则，防止测试环境掩盖问题。

## 11. UI 交互

主要范围：

- `CustomProviderForm.tsx`
- `ProviderEditorForm.tsx`
- `ProviderModelListPanel.tsx`
- `ModelDiscoveryDialog.tsx`
- `ProviderModelSettingsView.tsx`
- 中英文 i18n 资源

### Provider 表单

- 删除 Provider 协议选择器；
- 将地址标签和帮助文案明确为“API 根地址”；
- API key 仍通过现有安全凭据链路保存；
- Provider dirty-check、create/update payload 不再包含协议。

### 手工添加/编辑模型

- 在模型主表单中增加必填“模型协议”选择器，选项来自 `MODEL_PROTOCOLS`；
- 不放入折叠的高级设置，因为它是模型可调用的必要条件；
- 新模型输入 model id 后，在失焦或点击保存前调用 protocol suggestion command；命中目录时自动预选并显示来源，用户仍可修改；
- 编辑已保存模型时以持久化的 `model.protocol` 为准，不因目录更新重新覆盖；只有用户主动执行“按目录重新建议”才重新查询；
- 模型列表始终显示协议标记；
- 编辑协议后只影响后续新请求。

### 发现并采用模型

发现对话框为每个候选维护 `ModelProtocol | ''` 选择状态：

- 有目录 suggestion 的候选自动预选，并显示“来自模型目录”和匹配来源；
- 用户可以修改任何自动预选值，修改后的值优先；
- 没有 suggestion 的候选必须在该行手动选择协议；
- 任一待采用候选协议为空时禁用“添加/采用”，并显示字段错误；
- `ProviderModelSettingsView` 将候选及用户选择转换为带协议的 `ModelDraft`；
- 不从旧 Provider 协议或其他候选复制协议。

推荐提示文案：

> 已根据内置模型目录预选协议，请确认当前中转地址支持该协议；未识别的模型需要手动选择。

## 12. 测试计划

### 数据库与 store

- 迁移 028 后 Provider schema 无协议列、模型协议为 NOT NULL；
- 有显式合法 `model.protocol` 的行被保留；
- 模型协议为空但目录可精确/无冲突解析的行被回填，且结果与当前目录解析器一致；
- 只有旧 `provider.protocol`、模型协议为空且目录无法解析的行不会继承旧值，模型被移除且失效默认引用被清空；
- Provider 与凭据在上述迁移后仍存在；
- create/update/reload/export/import round-trip 保留每个模型的协议；
- 导入缺协议的已知模型会物化目录建议；未知模型缺协议、旧 Provider 协议或非法模型协议均失败。

### 模型目录

- 锁定版本生成结果可复现，CI 能发现未提交的目录变化；迁移 028 始终使用 v1 快照，即使当前目录升级也不改变历史迁移结果；
- Provider id + model id 只做区分大小写的精确命中；
- 仅无目录 Provider 的 model id 全局唯一协议共识可以生成建议；已知 Provider 不跨目录借用其他 Provider 的模型协议；
- 同一 model id 在不同目录协议冲突时不生成建议；
- Provider 目录只有一个受支持协议时，未知 model id 生成 `provider-catalog-uniform` 建议；混合协议目录不生成；
- 不受支持的上游 API 不会被错误映射成 Completions；
- 生成目录包含来源版本，并通过 license / attribution 检查。

### Adapter 与推理

用同一 Provider、同一根地址和同一 credential 配置三个模型，通过 fake server 验证：

- Completions 模型命中对应 endpoint、body 和 parser；
- Responses 模型命中对应 endpoint、body 和 parser；
- Anthropic 模型命中 Messages endpoint、headers、body 和 parser；
- streaming 与 non-streaming 使用同一协议分发层；
- 不存在协议默认分支，非法状态不会发送网络请求；
- 请求期间修改协议不改变在途请求，下一次请求使用新值；
- retry 解析当前默认模型，并在单次 retry 内冻结协议。

### Domain、IPC 与 UI

- Provider payload 不含协议，模型 payload 必须含协议；
- mapper、mock 与真实 service 对缺失协议行为一致；
- 模型协议选择可以保存、重新加载和编辑；
- 已知发现候选自动预选目录建议，用户覆盖后 mutation 使用用户值；
- 未知、冲突或不受支持的候选不预选，未手动选择时不能采用；
- 同一 Provider 下不同模型可以选择不同协议；
- Provider 页面无协议控件，模型列表展示协议；
- 中英文文案键保持一致。

### 回归命令

实施阶段至少执行项目现有的：

- Rust migration / provider settings / chat streaming / chat context 测试；
- TypeScript domain、mapper、service、mock 与 settings view 测试；
- Rust format、clippy 或项目等价检查；
- TypeScript typecheck、lint 和相关测试。

具体命令以仓库现有 scripts 和 CI 为准，不在设计文档中假设不存在的脚本名。

## 13. 分阶段实施顺序

1. 新增 `ModelProtocol`，锁定 pi-ai 目录基线并完成生成器、嵌入目录和共享解析器；
2. 新增迁移 028，使用目录解析器回填可识别旧模型，完成 settings store 的模型级持久化；
3. 更新 Rust command、发现/导入导出、TypeScript domain、IPC mapper 和 mock，使协议建议与模型契约统一；
4. 提升共享 `provider_api` 层，先接 streaming，再接 context compaction；
5. 修改 Provider/模型表单和发现对话框，完成目录预选、用户覆盖和未知模型手动选择；
6. 更新 fixture、i18n 和全部测试，删除遗留 Provider 协议引用与默认回退；
7. 做一次全仓搜索，确认运行时协议只来自已保存模型；目录只出现在添加/导入/迁移解析边界，Provider 没有协议。

## 14. 验收标准

1. 用户创建 Provider 时不再选择协议，只配置 API 根地址和 API key（以及必要的名称等管理信息）。
2. 用户发现或手工添加已知模型时，系统按固定模型目录自动预选协议并允许修改；只有无法可靠识别的模型才必须手动选择。
3. 同一 Provider 下的 Completions、Responses、Anthropic 模型共享地址与凭据，并分别走正确 adapter。
4. SQLite、Rust domain、Tauri IPC、TypeScript domain 和 UI 中，协议均由模型持有。
5. 运行时没有 `provider.protocol`、协议继承或 OpenAI Completions 默认回退。
6. 旧 Provider 协议不会被自动迁移；缺少模型协议且无法由锁定目录可靠解析的数据要求用户重新确认。
7. streaming 与上下文压缩通过同一集中分发层，配置错误在网络请求前失败。

## 15. 范围外

- 修改 DSH、pi-ai 或让 NonaCode 直接使用其 API map；
- 根据模型名称/label、模糊 model id、base URL、Provider 显示名称或试请求猜测协议；精确模型目录识别属于本期范围；
- 兼容、继承或静默迁移旧 Provider 协议；
- 新增 Azure、Bedrock、Vertex 等需要额外认证上下文的协议；
- 完整 tool-call 协议、模型生成 session title 等尚未存在的推理能力；
- 将一个混合协议 Provider 拆成多个用户可见 Provider。
