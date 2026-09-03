# 5a Auto Work 开发交接

> 更新时间：2026-09-03
> 基础设计：[docs/5a-auto-model-routing.md](./5a-auto-model-routing.md)

本文记录 5a Auto Work 当前实现、模块结构、未完成边界和换电脑后的继续顺序。

## 1. 当前结论

新请求只有一个用户入口 Auto Work，不再显示 Agent / Plan / Ask selector。内部根据任务选择四条路径：

~~~text
Auto Work
├─ Direct
├─ PlanOnly
├─ ExecuteDirect -> Review
└─ PlanExecute  -> Review
~~~

单模型必须完整可用，多模型只是可选的角色增强。旧 transcript、旧 queue context 和旧 modeId 继续可读，但新请求不应再发送或伪造 modeId。

当前不能宣称 Stage D 或生产切换完成：Rust Auto Work orchestrator 仍是 dormant/test-entry，生产 streaming dispatcher 仍走 legacy。

## 2. Git 基线与工作树

最近相关提交：

~~~text
d3e9a0c feat: add dormant stage c auto work orchestrator
c2aafa9 feat: add isolation and terminal contracts
b530e60 feat: add dormant stage b routing safety contracts
1609f7c feat: add dormant auto work routing contracts
c3c1c5c docs: extract 5a design into standalone doc, remove completed roadmaps
~~~

当前未提交改动覆盖 Composer/queue 双读、streaming snapshot 字段、queue 展示、usage 校验、Provider model roles 设置面板及相关测试。

当前新增文件：

~~~text
src/features/provider-settings/ModelRoutingSettingsPanel.tsx
src/features/provider-settings/ModelRoutingSettingsPanel.test.tsx
~~~

换电脑后先执行：

~~~bash
git status --short
git diff --stat
git diff --check
~~~

不要用 git reset --hard 覆盖当前改动。测试通过后建议把当前工作树作为一个独立提交保存。

## 3. 领域契约

定义在 [src/domain/autoWork.ts](../src/domain/autoWork.ts)：

~~~text
RequestedAction = auto | answer | plan | execute
ReviewPolicy = auto | strict
WriteAuthorization = notGranted | explicitCommand | confirmedAtGate
WorkPath = direct | planOnly | executeDirect | planExecute
~~~

TaskConstraint 只对当前请求生效：

~~~text
TaskConstraint {
  requestedAction
  reviewPolicy
}
~~~

默认是 auto + auto。未来 /answer、/plan、/execute、/strict-review 解析成一次性约束，不恢复旧 selector。

新 context 可省略 taskConstraint：

~~~text
{
  workingDirectory,
  modelId,
  attachments,
  taskConstraint?
}
~~~

旧 modeId 只作为 deprecated reader 字段：agent -> auto、plan -> plan、ask -> answer，review policy 均为 auto。新约束和旧 mode 同时存在且冲突、类型错误、值未知或 JSON malformed 时必须 fail closed。

Provider role 的 canonical 集合是：

~~~text
judge, direct, plan, execute, review, search
~~~

search 目前仅保留 schema；角色为 null 表示继承本 attempt 的 startModelId，显式绑定不可在运行时静默回落。

## 4. 整体结构

~~~text
Composer UI
  -> ChatComposerController
  -> ChatComposerService
  -> Mock/Tauri service
  -> Rust chat_composer store

ChatTurnQueueController
  -> legacy/new context mapper
  -> accepted context normalization
  -> ChatStreamingController
  -> Mock/Tauri streaming service
  -> 当前生产：legacy run_stream
  -> 目标生产：Auto Work orchestrator

Provider Settings UI
  -> ModelRoutingSettingsPanel
  -> ProviderModelSettingsController
  -> set-model-roles(expectedRevision, roles)
  -> Tauri IPC / Mock store
  -> Rust provider_model_role table
~~~

Auto Work dormant test path：

~~~text
run_auto_work
  -> route snapshot
  -> Judge
  -> Direct / PlanOnly / ExecuteDirect / PlanExecute
  -> isolation + MutationLedger + DiffArtifact
  -> Review
  -> PASS commit candidate / FAIL repair cycle
~~~

这条路径目前主要由 deterministic fixtures 驱动，尚未接入真实 provider phase invocation 和真实 executor。

## 5. 关键文件索引

| 责任 | 文件 | 当前状态 |
| --- | --- | --- |
| Auto Work 类型契约 | `src/domain/autoWork.ts` | 已有 Stage A/B 类型和枚举 |
| Composer 领域契约 | `src/domain/chatComposer.ts` | 新 context 可选 taskConstraint，旧 modeId 只读兼容 |
| Streaming snapshot 契约 | `src/domain/chatStreaming.ts` | 已定义 taskPolicy、workPath、phaseLog、latest payload 字段 |
| Composer UI | `src/features/chat-composer/ChatComposer.tsx` | 唯一 Auto Work 入口，模型/目录/附件 |
| Composer 控制器 | `src/features/chat-composer/ChatComposerController.ts` | scope、配置、发送结果校验 |
| Queue 控制器 | `src/features/chat-queue/ChatTurnQueueController.ts` | accepted context、约束规范化、consume 编排 |
| Queue UI | `src/features/chat-queue/ChatTurnQueuePanel.tsx` | 显示规范化约束 |
| AppShell 发送编排 | `src/app/AppShell.tsx` | 将 accepted constraint 传给 streaming |
| Streaming 前端校验 | `src/features/chat-streaming/ChatStreamingController.ts` | 身份、前缀、tool follow、usage 单调校验 |
| Tauri streaming store | `src-tauri/src/services/chat_streaming/store.rs` | 当前仍启动 legacy run_stream，只透传新字段 |
| Auto Work orchestrator | `src-tauri/src/services/auto_work_orchestrator.rs` | dormant/test-entry，生产未引用 |
| 安全与阶段契约 | `src-tauri/src/services/auto_work_contract.rs` | parser、allowlist、隔离、review、usage contracts |
| Provider routing UI | `src/features/provider-settings/ModelRoutingSettingsPanel.tsx` | 新增跨 Provider 角色面板 |
| Provider settings 容器 | `src/features/provider-settings/ProviderModelSettingsView.tsx` | 已挂载 routing panel |
| Provider roles Rust store | `src-tauri/src/services/provider_model_settings/store.rs` | load/persist/import/mutation/revision |
| Migration | `src-tauri/src/db/migrations/config/029_auto_model_routing.sql` | provider_model_role 表 |
| Dev inspector | `src/features/chat-streaming/ChatRequestInspectorDevPanel.tsx` | 目前只展示 request payload，phase log 待补 |

生产切换的硬边界集中在 Tauri streaming store 和 Auto Work orchestrator 之间：必须先把真实 provider phase invocation、隔离 executor、checker、事件/审计写入和 activation validator 接好，再修改生产 dispatcher 的唯一入口。

## 6. 已完成内容

### Stage A：数据与兼容

- migration 029_auto_model_routing.sql、provider_model_role 表和 migration 注册；
- Rust settings load/persist/import/mutation/revision 校验；
- TS provider settings domain、IPC、mapper、clone、mock parity；
- 原子 set-model-roles mutation；
- Composer context 的 taskConstraint? 和 deprecated modeId?；
- assistant snapshot 的 taskPolicy、taskConstraint、startModelId、workPath、phaseLog 字段；
- request payload 的 attempt/turn/phase/provider/model 字段定义；
- Composer、queue、transcript mapper 新旧形态双读；
- queue claim/consume 使用 accepted context，并把约束传给 streaming start。

主要文件：

~~~text
src/domain/chatComposer.ts
src/domain/chatStreaming.ts
src/domain/providerModelSettings.ts
src/domain/providerModelSettingsForm.ts
src/adapters/tauri/mappers/chatComposerMapper.ts
src/adapters/tauri/mappers/chatTurnQueueMapper.ts
src-tauri/src/services/chat_composer/*
src-tauri/src/services/chat_streaming/*
src-tauri/src/services/chat_turn_queue/store.rs
src-tauri/src/services/provider_model_settings/*
~~~

### Stage B：安全契约

[src-tauri/src/services/auto_work_contract.rs](../src-tauri/src/services/auto_work_contract.rs) 已有：

- 严格 Judge/Review parser；
- WorkPath、ReviewDepth、Phase；
- CatalogTool source/safety/permission；
- phase allowlist 和 executor 前 fail-closed gate；
- 64-call cap；
- isolation transaction、MutationLedger、DiffArtifact；
- route snapshot、explicit role/inherited start route；
- usage accumulator 和阶段交接信封。

这些是 dormant contracts，不代表真实 executor、安全后端和 provider phase invocation 已完成。

### Stage C：测试入口

[src-tauri/src/services/auto_work_orchestrator.rs](../src-tauri/src/services/auto_work_orchestrator.rs) 已覆盖：

- 四条内部路径；
- Review FAIL repair cycle，最多三次 Review；
- 写授权 gate；
- isolation commit/conflict 和 workspace drift；
- 单模型与单角色覆盖；
- 工具安全五层 fail closed。

生产 chat_streaming::start_response 当前没有调用 run_auto_work。

### Stage D：当前 UI 片段

ChatComposer.tsx：

- 移除模式 selector；
- 新增工作目录菜单；
- 保留模型/附件；
- pending、queue、普通发送保留 accepted context；
- 新提交不再带 modeId；
- 无 credential-ready 模型时引导 Provider 设置；
- 按 scope 恢复模型、工作目录、附件草稿。

ModelRoutingSettingsPanel.tsx：

- 已挂到 Provider master-detail 上方；
- 支持折叠摘要、全部继承、双模型模板、简洁三组、高级五角色；
- Search 显示未启用；
- 展示 enabled 模型、provider、credential、protocol、context window；
- 支持 dirty Save/Cancel、beforeunload、revision conflict、tombstone；
- 至少两个 credential-ready enabled 模型时显示非阻塞提示；
- 提供普通问答、只规划、复杂代码任务三种路由预览。

ChatTurnQueuePanel.tsx 显示规范化约束，不再渲染 undefined 的旧 mode。

ChatStreamingController.ts 的 usage 检查要求 input/output/total/elapsed 均不可递减，并校验 total = input + output。

## 7. 关键数据流

### 新 Composer 发送

~~~text
用户输入
  -> context（taskConstraint 可省略）
  -> ComposerController
  -> service acceptedContext
  -> 写入 user message
  -> AppShell 启动 streaming
  -> assistant snapshot 保存 taskPolicy/taskConstraint/startModelId
~~~

### 旧 queue 兼容

~~~text
context_json
  -> versioned mapper
  -> 新 taskConstraint 优先
  -> 缺失时映射旧 modeId
  -> 冲突/错误 block
  -> claim 前规范化并持久化
~~~

### ModelRoles 保存

~~~text
Panel draft
  -> 一次 set-model-roles(expectedRevision, roles)
  -> revision 校验
  -> Rust 校验 target 存在/enabled
  -> 重建 bindings
  -> 新 snapshot
~~~

## 8. 验证状态

最近精选 Vitest 已通过，覆盖 Composer、queue、mapper、routing panel、Provider view 和 streaming controller。换电脑后重新执行：

~~~bash
npm test -- --run \
  src/features/chat-composer/ChatComposer.test.tsx \
  src/services/MockChatComposerService.test.ts \
  src/adapters/tauri/mappers/chatComposerMapper.test.ts \
  src/adapters/tauri/mappers/chatTurnQueueMapper.test.ts \
  src/features/chat-queue/ChatTurnQueuePanel.test.tsx \
  src/features/chat-queue/ChatTurnQueueController.test.ts \
  src/features/provider-settings/ModelRoutingSettingsPanel.test.tsx \
  src/features/provider-settings/ProviderModelSettingsView.test.tsx \
  src/features/chat-streaming/ChatStreamingController.test.ts

npx tsc --noEmit
cargo check --lib --manifest-path src-tauri/Cargo.toml
cargo test --lib --manifest-path src-tauri/Cargo.toml
~~~

上一轮 Rust 全量测试编译通过，但曾因命令 120 秒超时被杀掉，需要在新环境完整跑完并记录最终结果。

## 9. 未完成内容

### P0：生产切换前必须闭合

- 真实 Auto Work production dispatcher 和真实 invoke_phase provider 调用循环；
- 真实隔离 worktree/transaction sandbox；
- MutationLedger、DiffArtifact 和只读 checker 的生产实现；
- executor 的 workspace/process/network/MCP enforcement；
- capability/version handshake：Dormant -> Ready -> Active；
- Active 后新请求不可达 legacy dispatcher；
- kill switch 只能 fail closed，不能静默回旧 agent。

### P1：Stage A/D 链路

- latest request payload writer 仍有路径未填充 attempt/turn/phase/provider/model；
- phase log 字段已定义，但生产尚未完整写 running/terminal entry；
- 用户结果摘要尚未完整展示 work path、phase、model chain、review outcome；
- Dev inspector 尚未展示完整 phase log；
- manual retry 需复用 accepted submission 的 startModelId，不能默认当前 default model；
- import、删除、禁用模型前需列出受影响角色并确认，成功后展示 clearedRoles；
- MockProviderModelStore 和 malformed payload matrix 仍需补齐专项测试。

### P2：体验与观测

- slash command parser；
- 单模型/多模型实际结果摘要；
- phase log/latest payload inspector；
- run usage 累计、transport retry 去重、final snapshot 求和测试；
- 键盘、屏幕阅读器、窄屏设置页 E2E；
- credential 漂移时 tombstone/warning/save 行为；
- ProviderModelListPanel 与 routing panel 的删除/禁用联动确认。

### P3：Stage E

Search 现在只保留 schema reservation。真实 Search 需要结构化请求、专用 allowlist、来源返回目标以及完整 usage/cancel/retry/phase log 测试。

## 10. 推荐继续顺序

1. 恢复依赖，跑第 7 节精选 Vitest、tsc、Rust check/test。
2. 提交当前工作树，例如 feat: complete auto work composer and routing settings。
3. 补 queue/transcript malformed matrix 和 manual retry accepted start model 语义。
4. 完成 latest payload/phase log writer，让 inspector 和用户摘要共用 snapshot 数据。
5. 完成删除/禁用 role 清绑定、确认、clearedRoles 和 mock parity。
6. 建立 activation validator，migration、route preflight、工具安全、真实 executor/checker 全通过才进入 Ready。
7. 一次性切 production dispatcher 到 Auto Work，并加入 Active/legacy unreachable 回归测试。
8. 最后做四路径、旧数据兼容、单/双模型、隔离 commit、review repair、窄屏和无障碍 E2E。

## 11. 不变量

- 零 role override 时所有阶段继承本 attempt 的 startModelId；
- 单 role override 只改变对应 phase route，不改变 WorkPath；
- Direct/PlanOnly 永不执行 Mutating/Unknown 工具；
- 写路径至少一次 Review，只有 PASS 且 workspace revision 未漂移才发布 candidate；
- 未获代码拥有的写授权不产生 mutation；
- provider error/cancel/truncation 后不推进阶段、不执行已收集工具；
- Internal/Candidate 文本、thinking、artifact、result 不进入公开 content、request excerpt、error 或日志；
- usage 的 input/output/total/elapsed 单调，且 total 等于 input 加 output；
- route、settings、catalog、credential 视图按 attempt 冻结；
- credential secret 不进入 transcript、phase log、warning、错误或日志；
- queue context 冲突和未知字段 fail closed；
- Active 后所有新请求不可达 legacy dispatcher。

## 12. 换电脑后的阅读顺序

1. 本文；
2. [docs/5a-auto-model-routing.md](./5a-auto-model-routing.md) 第 6、7、8、9、12 节；
3. [src/domain/autoWork.ts](../src/domain/autoWork.ts)；
4. [src-tauri/src/services/auto_work_contract.rs](../src-tauri/src/services/auto_work_contract.rs)；
5. [src-tauri/src/services/auto_work_orchestrator.rs](../src-tauri/src/services/auto_work_orchestrator.rs)；
6. [src/features/chat-composer/ChatComposer.tsx](../src/features/chat-composer/ChatComposer.tsx)；
7. [src/features/provider-settings/ModelRoutingSettingsPanel.tsx](../src/features/provider-settings/ModelRoutingSettingsPanel.tsx)。

最容易误判的地方：契约、兼容层和测试入口已经比较完整，但真实生产执行、阶段审计写入和 activation handshake 仍未完成。
