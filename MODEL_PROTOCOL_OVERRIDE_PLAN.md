# 模型级 API 协议覆盖（一个中转站挂多种协议的模型）

> 状态：**迁移 027（schema）已落地**；store 字段/消费点/前端接线待实施。
> 本文档为已评审通过的实施计划，后续按此继续。

## 背景与调研结论

用户的中转站（opencode.ai/zen）不同模型走不同协议：muse-spark-1.2-contributor 需 `openai-responses`，mimo-v2.5 需 openai completions，还可能有 `anthropic-messages` 模型。目前协议是 **provider 级**（`provider_model_provider.protocol`，迁移 023），换模型就得改整个 provider 的协议。

调研 deepseek-harness（dsh）结论：

- dsh 中**协议本质上是"模型描述符"的属性**：目录 provider（pi-ai 注册表）里每个模型自带协议（哪些走 Responses/Completions 是目录数据，不按名字硬编码）——这是用户当年"没选过协议"的原因（目录路由 + 自定义 baseURL）。
- 但对**自定义中转站** dsh 同样要求选协议，且明确承认局限："One wire protocol per route —— 混合协议路由无法容纳另一种协议的模型，workaround 是拆成两个 provider"。
- dsh 的发现接口（`GET /models`）**不做协议探测**（只读 id/上下文窗口/输出上限）；模型级覆盖（`modelOverrides`）只用于模态等字段。

因此 NonaCode 采用**模型级可空协议覆盖**：`model.protocol = NULL` 表示跟随 provider 协议（完全向后兼容），设值则按模型路由——比 dsh 的"拆两个 provider"体验更好。

## 语义

- `provider_model_model.protocol TEXT NULL`，CHECK 允许 NULL 或三个合法值。
- 生效协议 = `model.protocol ?? provider.protocol`；`resolve_provider_from_snapshot` 与 `non_streaming_complete` 两处消费点按此解析。
- 迁移后所有存量模型为 NULL → 行为与现状逐字节一致。
- 发现（discover）不填充协议（`/models` 无此信息，dsh 亦不探测），发现的模型默认继承。

## 后端改动

### 1. 迁移 027（`src-tauri/src/db/migrations/`）✅ 已完成

- 新建 `config/027_model_protocol_override.sql`：
  ```sql
  ALTER TABLE provider_model_model ADD COLUMN protocol TEXT
      CHECK (protocol IS NULL OR protocol IN ('openai-completions', 'openai-responses', 'anthropic-messages'));
  ```
- `mod.rs:215` 后注册；`mod.rs` 中 13 处 `assert_eq!(version, 26)` → 27。
- `db/recovery.rs:653` `LATEST.config: 26` → 27（含 797 行断言）。
- 测试：schema 测试补 `column_exists("provider_model_model", "protocol")`；新增升级测试 `config_v26_fixture_upgrades_to_v27_adding_model_protocol_override`：升到 27 后存量模型 protocol 为 NULL、模型表 CHECK 拒绝 `'invalid-protocol'`。

### 2. `services/provider_model_settings/store.rs`

- `ProviderModelDefinition`（:78）+ `pub protocol: Option<String>`（serde camelCase，DTO 为 `protocol: string | null`）。
- `ModelDraft`（:168）+ `pub protocol: Option<String>`（`#[serde(default)]`，缺席 = 继承）；`validate_model_draft`（:1339）：Some 时走 `validate_protocol`。
- `apply_mutation` UpsertModel（:641-657）：更新与插入两条路径都赋值 protocol。
- `validate_snapshot`（:1214-1226 模型段）：Some 时校验合法。
- 持久化三件套：`load_snapshot` SELECT（:996）+ `read_model_row`（:1040，新列索引）+ `persist_snapshot` INSERT（:1105）。
- 导入：`ImportedModel`（:270）+ `protocol: Option<String>`；`parse_import_document` 模型对象解析（:913-941）：键可选，缺席/`null` = 继承，存在则 `validate_protocol`；staging 应用处透传。
- `seed_provider_fixture` 不动（全部继承，避免波及现有断言与 TS 镜像 fixture）。
- 新测试：upsert 带 protocol 覆盖持久化并重载回读；`validate_model_draft`/快照拒绝非法值；导入文档含模型协议的 round-trip（镜像 MockProviderModelStore.test.ts:335 的 provider 级用例）。

### 3. 消费点

- `chat_streaming/store.rs` `resolve_provider_from_snapshot`（:730-758）：循环里已持有匹配的 `model`，match 改为：
  ```rust
  let effective = model.protocol.as_deref().unwrap_or(provider.protocol.as_str());
  let kind = match effective { "anthropic-messages" => Anthropic, "openai-responses" => Responses, _ => OpenAi };
  ```
  注释同步更新（:741-743）。新增测试：provider=`openai-completions` + 模型覆盖 `openai-responses` → `ProviderAdapterKind::Responses`（仿 :1715 的 `resolve_retry_provider` 测试构造快照）。
- `chat_context/store.rs`：`summarize_history`（:902 已拿到 `(&ProviderDefinition, &ProviderModelDefinition)`）计算 effective protocol 传入；`non_streaming_complete`（:976）签名加 `protocol: &str` 参数，内部 `match provider.protocol`（:986）改用该参数。

### 4. 命令层

零改动 —— `upsert-model` 载荷自然多一个 `protocol` 字段（`tag="action"` 枚举 + camelCase 自动处理）。

## 前端改动

1. `src/domain/providerModelSettings.ts`：`ProviderModelDefinition.protocol?: ProviderProtocol | null`；`UpsertModelMutationInput.model.protocol?: ProviderProtocol | null`；`modelDraftValidationError`/`providerModelSettingsSnapshotValidationError` 增加非空校验（复用 `providerProtocolValidationError`）；新助手 `effectiveModelProtocol(model, provider): ProviderProtocol`。
2. `src/domain/providerModelSettingsForm.ts`：表单 `ModelDraft.protocol: string`（`''` = 跟随 Provider，域层合法）；`modelDraftFromDefinition`（null→`''`）、`modelDraftFromDiscoveryCandidate`（→`''`）、`upsertModelMutation`（`''`→null）、`toggleModelMutation` round-trip 自动保留。
3. `src/adapters/tauri/ipc/providerModelSettings.ts`：模型 DTO + `protocol: string | null`。
4. `src/adapters/tauri/mappers/providerModelSettingsMapper.ts` `mapModel`（:138）：`protocol == null ? null : expectEnum(dto, 'protocol', PROVIDER_PROTOCOLS, context)`；mapper 测试补非法模型协议拒绝用例。
5. `src/services/TauriProviderModelSettingsService.ts` `cloneMutationInput` upsert 分支（:108-121）：+ `protocol: input.model.protocol ?? null`；service 测试断言精确 DTO。
6. `src/mocks/MockProviderModelStore.ts`：`upsertModel`（:353）更新路径枚举 + protocol（null 归一化）；`ImportedModel`（:33）+ 模型 diff（:228）；fixtures 不动（字段可选，与 Rust seed 镜像一致：全部继承）。
7. UI `src/features/provider-settings/ProviderModelListPanel.tsx`：
   - 模型编辑表单（:97-128）"高级" `<details>` 内加协议 `<select>`（沿用 CustomProviderForm.tsx:70-82 的样式模式）：选项 = `''`（label `settings.providers.field.modelProtocolFollow`）+ `PROVIDER_PROTOCOLS.map`（域层常量直接渲染，满足硬编码守卫；不内联数组字面量）。
   - 模型行（:69-95）：仅当 `model.protocol` 设值时显示协议 pill（title 复用 `settings.providers.field.protocol`），表示与 provider 协议分叉。
8. `src/i18n/messages/settings.ts`：新键 zh+en 各两枚——`settings.providers.field.modelProtocol`（'模型 API 协议'/'Model API protocol'）、`settings.providers.field.modelProtocolFollow`（'跟随 Provider'/'Follow provider'），过 messages.test.ts 双语 parity 门禁。
9. 测试：domain（校验 + mutation 工厂 + effectiveModelProtocol）、mapper（null/非法）、TauriService（精确 DTO）、MockStore（upsert 协议变更触发 revision）、View（改模型协议 select → onMutate 载荷含 protocol；默认为"跟随"）。

## 验证

1. `cd src-tauri && cargo test --lib`（全量，现 652 用例通过基线）。
2. 前端 `pnpm test` + `tsc --noEmit` + `node scripts/frontend-hardcoding-guard.mjs`。
3. 手动验收：opencode-go provider 协议保持 `openai-completions` → 编辑 muse-spark-1.2-contributor 协议选 `openai-responses`、mimo-v2.5 保持跟随 → 两个模型在同一 provider 下分别可用，无需再整体切换。

## 范围外

- 发现时协议自动探测（`/models` 不返回协议信息，dsh 也不做；错误信息如 "not supported for format openai" 已足够定位，需手动切换）。
- 内置模型目录/注册表（dsh 的 pi-ai catalog 方案）——留作后续方向。
- 按模型协议的连通性"测试"按钮。
