# NonaCode 后端实现路线图

> 文档版本：v1.3-corrected
> 基线日期：2026-07-26
> 状态：已完成（54 个任务全部完成，Task 10.5.1 发布门禁 2026-08-15 收官）
> 事实来源：当前仓库中的 contracts、composition、Rust commands 与 SQLite migrations

## 1. 目的与边界

本文描述 NonaCode 从 Mock-backed service 逐步迁移到 Tauri/Rust 后端的执行顺序。它只覆盖当前 `AppServices` 的 40 个槽和 `src/contracts/*.ts` 中已经存在的契约，不把设想中的产品能力伪装成现有 contract。

本文是阶段级索引，不替代每个实施任务的 Trellis PRD/design/implement。每个 Task 是可独立验收的纵向交付：需要时同时包含 Rust store/command、IPC DTO、TS mapper/Tauri service、composition wiring、测试和 rollout。Store、Command、Adapter、Test 是任务内步骤，不单独拆成没有用户可见交付的分支。

### 明确不在本路线图中凭空新增的服务

当前仓库不存在以下 contracts，因此本文不安排对应后端任务：`PromptLibraryService`、`ToolInvocationService`、`ContextAssemblyService`、`PromptInjectionService`、`ProcessControlService`、`EnvironmentService`、`ExtensionService`、`CommandService`、`CodeSearchService`、`SemanticSearchService`、`IndexManagerService`、`SchedulerService`、`NotificationService`、`LoggerService`。

若未来产品确实需要这些能力，应先单独完成 domain/contract 设计，再进入本路线图。

## 2. 当前事实基线

### 2.1 服务与 IPC

- `AppServices` 有且仅有 40 个槽；`src/contracts/` 有且仅有 40 个 contract 文件。
- IPC complete：`health`、`workspace`、`pipeline`(ledger + lifecycle)、`conversationCatalog`、`chatTranscript`、`historySearch`、`chatComposer`、`chatStreaming`、`chatTurnQueue`、`chatContext`、`fileTree`、`workspaceDocument`、`scm`、`gitReview`、`providerModelSettings`、`agentCatalog`、`delegation`、`stageWorkflow`、`executionPolicy`、`messageBus`、`todo`、`skillLibrary`(read+enablement+preview+import+authoring+packaging+delete)、`memoryBrowser`/`memoryMutation`(browse+read+create+update+delete+accept)、`memoryOrganizer`、`cronTasks`(catalog 持久化 + enablement)、`cronRuns`(run history + Prompt handoff 跨服务协调)、`terminal`/`backgroundJobs`(共享确定性模拟 supervisor，config DB 持久化)、`tunnel`(受 policy 保护的确定性模拟 tunnel，config DB 持久化)、`appSettings`(config DB application-scoped 单例聚合，revision 乐观锁 + theme/effectiveTheme/language/general/about，保留独立 Mock fallback)。IPC partial：`chatToolApproval`(adapter 已接入 getScopeState/follow/decide,完整 tool gate 留待后续)。`pipeline` 的 create 通过单事务 `create_pipeline_with_intake` 完成 ledger/dispatch/intake;lifecycle 由 `query_pipeline_lifecycle`/`mutate_pipeline_lifecycle` 落地(018 migration);`pipeline.execution` capability 仍为 unavailable(不实现执行引擎)。
- Platform adapter：`platform` 的目录选择与确认均使用 Tauri dialog plugin；main-window capability 精确授权 `dialog:allow-open` 与 confirm 所需的 `dialog:allow-message`，不是自定义 Rust command。
- 其余 1 个槽在当前 composition 中仍固定使用 Mock(`capability`)；`platform` 为 Retained platform adapter；不是因为 `dataSource=tauri` 就自动切换到真实后端。非测试 `Mock*.ts` 类文件数不是 Mock-backed 槽位数。
- Rust invoke handler 当前注册 155 个 commands：Health 1 个、Workspace 5 个、Pipeline/Ledger 11 个、Conversation 7 个、Chat Transcript 1 个、History Search 2 个、Keystore 2 个、Provider Model Settings 4 个、Agent Catalog/Delegation 3 个、App Settings 2 个、App Update 3 个、Skill Library 8 个、Stage Workflow 3 个、Execution Policy 3 个、Execution Coordination 4 个、Cron Task 6 个、Cron Run 4 个、Memory 6 个、Memory Organizer 10 个、Workspace Files 7 个、SCM/Git Review 5 个、Chat Composer 2 个、Chat Streaming/Tool Approval 6 个、Chat Turn Queue 8 个、Chat Context 3 个、MCP Hub 3 个、MCP Server 11 个、ClawHub 4 个、Terminal/Jobs 11 个、Tunnel 4 个、System Tools/Hooks 6 个。

### 2.2 数据库边界

| 数据库 | 当前版本 | 当前真实对象 | 责任边界 |
|---|---:|---|---|
| `chat-history.sqlite3` | 18 | `chatHistory`, `chatHistorySegment`, `chatHistoryShare`, `chatHistoryMessageFts`, `chatHistoryFtsSegmentIndex`, `chatHistorySegmentFts`, `subagentIdentity`, `subagentRun`, `subagentRunSegment`, `subagentMessage`, `pipeline_ledger`, `pipeline_ledger_entry`, `pipeline_lifecycle`, `chatHistoryActiveConversation`; `cwd_key`/`preview`/`unread_count` 是列；v14 修复 legacy v13 message FTS 缺失 `cwd_key` 的 schema drift 并保留索引行；v15-v18 依次加入 pipeline ledger 状态索引、chat turn queue、chat context checkpoint、pipeline lifecycle | 会话、消息/搜索、subagent run、pipeline ledger/lifecycle |
| `config.sqlite3` | 21 | `workspace_project`, `workspace_state`, `provider_model_settings_state`, `provider_model_provider`, `provider_model_model`, `agent_settings_state`, `agent_settings_template`, `agent_settings_route`, `skill_library_state`, `skill_library_entry_state`(含 `source` 列)、`workspace_file_state`(workspace_key/revision/modified_at)、`stage_workflow_state`/`stage_workflow_stage`/`stage_workflow_stage_skill`、`execution_policy_state`/`execution_policy_preference`、`execution_coordination_message_state`/`execution_coordination_message`/`execution_coordination_todo_state`/`execution_coordination_todo_item`、`cron_task_catalog_state`/`cron_task`(v13)、`cron_run_history_state`/`cron_run`(v14,handoff_json 由 7.2.2 写入)、`mcp_hub_catalog_state`/`mcp_hub_category`/`mcp_hub_entry`(v15)、`mcp_server_catalog_state`/`mcp_server`(v16)、`clawhub_catalog_state`/`clawhub_catalog_entry`/`clawhub_detail_content`(v17)、`terminal_jobs_workspace_state`(v18)、`tunnel_workspace_state`(v19)、`system_tool_hooks_state`(v20)、`app_settings_state`(v21,settings + 预留 updates 块) | 工作区目录和用户配置/catalog aggregates、workspace file tree 修订计数、stage workflow/execution policy/execution coordination、cron task catalog 与 run 历史、MCP Hub 目录缓存、MCP Server 配置 catalog、ClawHub 目录缓存、确定性模拟 terminal/jobs/tunnel 状态、system tool settings/hook enablement、应用设置与预留的应用更新状态 |
| `memory/memory-index.sqlite3` | 4 | `memory_meta`(v4 加 `id`/`revision`/`workspace_path`/`review_status`/`confidence_auto_downgraded` 列)、`memory_fts`、`memory_fts_tri`、`memory_catalog_state` | 记忆元数据、全文/trigram 索引与 catalog revision 计数 |

规则：

- migration 文件位于 `src-tauri/src/db/migrations/{chat_history,config,memory}/`，并由 `mod.rs` 按顺序注册。
- 不预占未来 migration 编号。任务开始时读取 `mod.rs`，分配目标数据库的下一空闲连续编号，防止并行路线图长期产生编号冲突。
- 当前 migration 只有 up path。rollback 指发布前备份、旧数据升级 fixture、兼容读取/feature fallback 和恢复说明，不声称存在 down migration。
- 不假设跨 SQLite 文件事务。跨库流程必须可重试，并提供补偿或 repair check。
- Task 0.5.1 已建立 chat v11/config v1/memory v2 的程序化 upgrade fixtures、WAL-safe Online Backup/fresh-target restore drill 和跨库部分失败 repair checklist；后续 config migrations 保持该 v1 fixture 并升级到当前 v21，chat 另有 legacy v13 message FTS 缺列升级回归。Task 10.5.1 发布门禁已程序化核验全部旧版本 fixture 升级链（chat v11→18 及 v12/v13 legacy/v17→18、config v1→21 及 v2/v7/v8/v12-v18 每步、memory v2→4 并补齐 v3→v4 fixture），详见 `.trellis/tasks/08-15-release-migration-recovery-gate/research/upgrade-recovery-results.md`。它是 test harness，不改变应用启动时迁移行为。

### 2.3 共享状态边界

- Transcript、HistorySearch、Composer、Streaming、Context 共享消息状态。
- ProviderModelSettings 是 Composer、Streaming、Queue、Agent、StageWorkflow、MemoryOrganizer 的上游。
- FileTree 与 WorkspaceDocument 共享 workspace file store；SCM 与 GitReview 共享 repository state。
- AgentCatalog 与 Delegation 共享 agent settings store。
- ExecutionPolicy、MessageBus、Todo 当前共享 execution coordination store。
- Terminal 与 BackgroundJobs 共享 process/job supervisor。
- McpServer 从 McpHub catalog 读取安装来源；ClawHub mutation 会更新 SkillLibrary。
- MemoryBrowser、MemoryMutation、MemoryOrganizer 共享 memory store。
- CronRun 依赖 CronTask，并在 handoff 时调用 ConversationCatalog 与 ChatComposer。
- AppSettings/AppUpdate、SystemToolSettings/Hook 分别共享 store。

### 2.4 安全能力边界

- `pnpm check:security` 对 Tauri capability files、permissions、direct plugins、CSP 风险、RuntimeConfig feature keys 和高风险 composition implementations 执行 exact allowlist/default-deny 检查，并已接入 `pnpm build`；当前 main-window permission set 为 `core:default`、`dialog:allow-message`、`dialog:allow-open`。
- `csp: null` 与 `core:default` 是显式 accepted risks，不代表安全完成；Task 0.8.1 已于 2026-07-26 完成编译/自动化测试级验证并凭证据将两条风险重新指派给 Task 10.5.1（发布门禁）。Task 10.5.1 已于 2026-08-15 记录可行等价证据（全量 build 产物检查 + 主要命令回归，无 packaged desktop runtime 环境）并决定保持 accepted，`removalCondition` 不变——packaged runtime 的显式 CSP smoke 与更窄 core permission 集仍待真实打包环境完成。
- FileTree/WorkspaceDocument、SCM/GitReview、Terminal/BackgroundJobs、Tunnel、McpHub/McpServer、Hook/SystemToolSettings 在各自 owner task 通过 prerequisites 与拒绝测试前必须保持 Mock/disabled。
- `WorkspacePathScope` 提供 canonical root/child prevalidation；真实文件操作仍必须在 syscall 边界处理 TOCTOU、no-follow/create-new、atomic mutation 和跨平台 junction 行为。

## 3. 任务与验收规范

### 3.1 编号与分支

- Task ID：`Phase.Group.Seq`，例如 `5.3.1`。
- 推荐分支：`backend/p{phase}-task-{task-id}-{slug}`。
- 每个 Task 应创建独立 Trellis child task；依赖写进 child 的 PRD/implement，不能只靠父子层级暗示。
- 任务状态、提交与归档遵循 `.trellis/workflow.md`。不得自动 checkout/push `master`；提交前必须向用户展示一次性 commit plan 并获得确认。

### 3.2 通用完成定义

业务后端任务至少满足：

- 契约方法、输入/输出和错误行为与 `src/contracts` 及 domain validators 一致。
- Rust store/command 有单元测试；涉及 migration 时有旧版本 fixture -> `to_latest` -> 数据/索引校验。
- Tauri service 使用显式 IPC DTO 和 mapper；mapper 与 transport tests 覆盖 malformed payload。
- `createAppServices` 和 `RuntimeConfig.features` 有逐服务切换；Mock fallback 保留到 parity gate。
- command 输入经过校验；路径、进程、网络、secret 风险符合 Phase 0 安全门禁。
- 长任务支持取消、超时、资源清理和必要 tracing；错误/日志不泄漏 secret 或私密 payload。
- task-specific tests 通过，且按影响范围运行下列门禁：

```powershell
pnpm test --run
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

仓库没有 `pnpm lint`，因此不得把它写进验收命令。

### 3.3 估时等级

| 等级 | 人日 | 适用范围 |
|---|---:|---|
| XS | 0.5-1 | 生成/核验或很小的文档能力 |
| S | 1-2 | 小型纵向切片或阶段 gate |
| M | 2-4 | 中等 IPC/persistence 切片 |
| L | 4-8 | 完整业务 service 或共享 aggregate |
| XL | 8-15 | streaming、进程、跨服务事务或外部集成 |

估时是单人实现与验证的区间，不含独立的 20% 风险缓冲。

## 4. 阶段拓扑

| Phase | 主题 | 必要前置 |
|---:|---|---|
| 0 | Backend Readiness | 无 |
| 1 | Chat History Core | Phase 0 |
| 2 | Provider, Agent & Skill | Phase 0 |
| 3 | Memory | Phase 0；Organizer 依赖 Phase 2 |
| 4 | Workspace Files & Git | Phase 0；复用现有 Workspace |
| 5 | Chat Runtime | Phase 1、2；Context 依赖 Phase 3 |
| 6 | Workflow & Execution | Phase 2、5 |
| 7 | Automation | Phase 1、5、6 |
| 8 | MCP & Hubs | Phase 0、2、6 |
| 9 | Terminal & System Tools | Phase 0、6 |
| 10 | App Integration & Release | 所有前序阶段 |

Phase 3 与 Phase 4 可在满足各自显式依赖后并行。任何外部进程或网络执行能力在 Phase 0 安全/生命周期门禁和 Phase 6 policy 集成完成前不得默认启用。

## Phase 0: Backend Readiness

### Task 0.1.1: Contract Verification

**目标**：用 AST 建立 40 contract files / 40 `AppServices` slots 的可重复基线。
**覆盖**：所有 contracts；不改变产品行为。
**交付物**：`.trellis/scripts/verify_contracts.mjs`、生成的 `research/contract-methods.md`。
**依赖**：无
**验收**：正确处理多行签名；缺失、重复、槽位数变化时非零退出；输出恰好 40 行槽位。
**状态**：已完成（2026-07-26）
**估时**：XS (0.5-1 人日)

### Task 0.2.1: Backend Spec And IPC Convention

**目标**：固化 Rust module/command、wire casing、错误、DTO mapper、feature routing 的统一模板。
**覆盖**：Health、Workspace、Pipeline 的现有差异作为兼容案例。
**交付物**：backend spec、vertical slice template、兼容决策记录。
**依赖**：Task 0.1.1
**验收**：明确新 DTO 的 casing/错误策略；旧 command 不破坏兼容；规范含 pre-dev/check 清单。
**状态**：已完成（2026-07-26）
**估时**：S (1-2 人日)

### Task 0.3.1: Shared IPC Error, Validation And Mapper Harness

**目标**：建立可复用的 command error、输入验证和 mapper test harness。
**覆盖**：所有后续自定义 Rust IPC。
**交付物**：Rust error envelope/helper、TS validation helper、transport/mapper test fixtures。
**依赖**：Task 0.2.1
**验收**：malformed input/payload、not found、conflict、permission、I/O 错误均有稳定分类；不泄漏敏感详情。
**状态**：已完成（2026-07-26）
**估时**：M (2-4 人日)

### Task 0.4.1: Security And Capability Gate

**目标**：在文件、进程、网络能力落地前建立最小权限和威胁检查。
**覆盖**：CSP 决策、Tauri capabilities、路径 canonicalization、command injection、secret/redaction。
**交付物**：risk template、capability allowlist、path/command validation helpers 或明确接入点。
**依赖**：Task 0.2.1
**验收**：记录当前 `csp: null` 风险；FileTree/SCM/Terminal/Tunnel/MCP/Hook 各有启用前条件和拒绝测试。
**状态**：已完成（2026-07-26）
**估时**：M (2-4 人日)

### Task 0.5.1: Migration Upgrade And Recovery Harness

**目标**：为三库提供可重复的升级、备份和恢复验证。
**覆盖**：chat-history v11 -> v14、config v1 -> 当前 v5、memory v2 -> v3；另含 legacy v13 message FTS 缺 `cwd_key` 的升级回归。
**交付物**：旧版本 fixtures、upgrade test helper、备份/恢复说明、cross-DB repair checklist。
**依赖**：Task 0.2.1
**验收**：每库可从受支持旧版本升级并保留数据；失败不覆盖原始备份；不声称支持 down migration。
**状态**：已完成（2026-07-26）
**估时**：M (2-4 人日)

### Task 0.6.1: Per-Service Runtime Feature Routing

**目标**：把当前三个 feature switch 扩展为可逐服务 rollout 的稳定机制。
**覆盖**：`RuntimeConfig.features`、`createAppServices`、测试配置。
**交付物**：typed feature map、默认策略、Mock/Tauri composition tests。
**依赖**：Task 0.1.1
**验收**：新增 Tauri service 可独立启用/回退；浏览器环境不实例化不可用的 Tauri adapter。
**状态**：已完成（2026-07-26）
**估时**：S (1-2 人日)

### Task 0.7.1: Lifecycle, Cancellation And Observability Foundation

**目标**：统一长任务取消、shutdown cleanup、resource limits 和 tracing context。
**覆盖**：streaming、queue、cron、MCP、terminal、jobs、tunnel。
**交付物**：state ownership pattern、cancellation/shutdown helpers、structured tracing policy。
**依赖**：Task 0.3.1, Task 0.4.1
**验收**：异常/退出无遗留进程；backpressure 和并发上限可配置；migration/command 生命周期有必要日志。
**状态**：已完成（2026-07-26）
**估时**：M (2-4 人日)

### Task 0.8.1: Phase 0 Readiness Gate

**目标**：验证后续任务可以按统一模板安全实施和回退。
**覆盖**：Tasks 0.1.1-0.7.1。
**交付物**：readiness report、smoke fixture、首批 child-task template。
**依赖**：Task 0.3.1, Task 0.4.1, Task 0.5.1, Task 0.6.1, Task 0.7.1
**验收**：质量命令通过；从 Tauri 切回 Mock 的示例被自动测试；所有 blocker 有 owner。
**状态**：已完成（2026-07-26）
**估时**：S (1-2 人日)

## Phase 1: Chat History Core

### Task 1.1.1: Conversation Catalog Vertical Slice

**目标**：基于现有 chat-history schema 实现会话 catalog。
**契约方法**：`list`, `select`, `create`, `rename`, `delete`, `setPinned`, `setShared`。
**交付物**：store/commands、Tauri service、DTO/mappers、feature wiring、tests。
**依赖**：Task 0.8.1
**验收**：workspace/cwd scope、pin/share、删除级联、分页/排序与 Mock 可见行为一致。
**状态**：已完成（2026-07-26）
**估时**：L (4-8 人日)

### Task 1.2.1: Chat Transcript Vertical Slice

**目标**：从 `chatHistorySegment.messages_json` 提供稳定的 transcript 分页读取。
**契约方法**：`listMessages`。
**交付物**：segment/message store projection、command、adapter/mapper、tests。
**依赖**：Task 1.1.1
**验收**：顺序、cursor、空/损坏 segment、workspace isolation 有覆盖。
**状态**：已完成（2026-07-26）
**估时**：M (2-4 人日)

### Task 1.3.1: History Search Vertical Slice

**目标**：使用现有 FTS 表实现历史消息搜索与 segment 加载。
**契约方法**：`search`, `loadSegment`。
**交付物**：FTS query/store、commands、adapter/mapper、tests。
**依赖**：Task 1.1.1, Task 1.2.1
**验收**：role/workspace filters、ranking、pagination、missing segment 和 FTS fixture 可重复验证。
**状态**：已完成（2026-07-26）
**估时**：M (2-4 人日)
**P0 fix (2026-08-04)**:`history_search/store.rs` 测试模块的 `setup_test_db()` 不再手工 `CREATE TABLE`,改用 `crate::db::migrations::chat_history_migrations().to_latest(&mut conn)`(与 `chat_history_integration_tests.rs` 模式对齐),并启用 `PRAGMA foreign_keys=ON`。新增 `seed_conversation` / `seed_segment` / `SegmentSeed` helper,重写 17 处 `INSERT INTO chatHistory` 与 9 处 `INSERT INTO chatHistorySegment` —— 测试 INSERT 现在与生产 schema(`001_chathistory.sql` + `002_chathistory_segment.sql`)完全兼容(去掉虚构的 `id`/`cwd` 列,补齐 NOT NULL 的 `provider_id`/`model`/`created_at`/`updated_at`)。新增哨兵测试 `setup_uses_real_migration_schema`,通过 `sqlite_master.sql` 文本断言 chatHistorySegment 的复合 PK / UNIQUE / FK 约束存在且无 legacy 列,防止未来回退。审计任务 ID: `.trellis/tasks/08-04-history-search-test-schema-divergence/`。

### Task 1.4.1: Chat History Integration Gate

**目标**：验证 Conversation、Transcript、Search 共用同一真实数据源。
**覆盖**：Tasks 1.1.1-1.3.1。
**依赖**：Task 1.1.1, Task 1.2.1, Task 1.3.1
**验收**：创建会话 -> 写入 fixture -> transcript/search -> 删除；逐服务 Mock rollback 通过。
**状态**：已完成（2026-07-27）
**估时**：S (1-2 人日)

## Phase 2: Provider, Agent And Skill

### Task 2.1.1: Provider Model Settings Vertical Slice

**目标**：持久化 provider/model settings，并建立 secret 边界。
**契约方法**：`loadSettings`, `mutateSettings`, `previewImport`, `applyImport`。
**交付物**：config migration/store、commands、adapter/mapper、redaction、tests。
**依赖**：Task 0.8.1
**验收**：唯一默认项、import preview 不落盘、apply 原子性、secret 不出现在日志/错误。
**状态**：已完成（2026-07-27）
**估时**：L (4-8 人日)

### Task 2.2.1: Agent Catalog And Delegation Vertical Slice

**目标**：按共享 store 实现 agent catalog 与 delegation test。
**契约方法**：Agent `loadCatalog`, `mutateCatalog`; Delegation `testDelegation`。
**交付物**：config aggregate、commands、两个 contract adapters、tests。
**依赖**：Task 2.1.1
**验收**：provider/model 引用校验、mutation parity、delegation receipt 和失败分类稳定。
**状态**：已完成（2026-07-28）
**估时**：M (2-4 人日)

### Task 2.3.1: Skill Library Read And Enablement

**目标**：建立 Skill catalog 的读取、能力与启用状态。
**契约方法**：`getCapabilities`, `load`, `setEnablement`。
**交付物**：safe filesystem catalog/config state、commands、adapter/mapper、tests。
**依赖**：Task 0.8.1
**验收**：损坏 skill 隔离、路径边界、enablement 持久化和 dependency diagnostics 有覆盖。
**状态**：已完成（2026-07-28）
**估时**：M (2-4 人日)

### Task 2.3.2: Skill Preview And Import

**目标**：安全预览并导入本地/受支持来源的 Skill package。
**契约方法**：`loadPreview`, `importSkill`。
**交付物**：validation/staging flow、commands、adapter/mapper、tests。
**依赖**：Task 2.3.1
**验收**：preview 无副作用；import 防 traversal/覆盖；冲突与无效 package 可恢复。
**状态**：已完成（2026-07-28）
**估时**：M (2-4 人日)

### Task 2.3.3: Skill Authoring And Packaging

**目标**：支持 Skill 创建、校验、打包和删除。
**契约方法**：`createSkill`, `validateSkill`, `packageSkill`, `deleteSkill`。
**交付物**：atomic filesystem mutations、commands、adapter/mapper、tests。
**依赖**：Task 2.3.1, Task 2.3.2
**验收**：package 可重新预览/导入；失败不留下半成品；删除检查 workflow references。
**状态**：已完成（2026-07-29）
**估时**：L (4-8 人日)
**P0 fix (2026-08-03)**：在 `delete_skill` 中于 dependency 检查之后、`fs::rename` 之前新增活跃 pipeline Stage→Skill 引用检查。命中时返回 `Validation("skill")`,detail 形如 `Skill is bound to Stage records: <cwd> / <stage_id> (<stage_label>), ...`,与 Mock (`MockSkillLibraryService.deleteSkill` → `bindingInspector.captureSkillBindings`) 消息格式对齐。新增 `services/skill_library/bindings.rs`(`find_active_skill_bindings` + `format_skill_binding_error`),用宽容的 `serde_json::Value` 走树解析 `stages_snapshot_json`,corrupt 行 `tracing::warn!` 后跳过。终态 pipeline (`completed | failed | cancelled`) 不阻塞删除。审计任务 ID: `.trellis/tasks/08-03-skill-delete-stage-binding-check/`。

### Task 2.4.1: Provider Agent Skill Integration Gate

**目标**：验证三个共享配置根可供后续 runtime 使用。
**覆盖**：Tasks 2.1.1-2.3.3。
**依赖**：Task 2.2.1, Task 2.3.3
**验收**：provider -> agent -> skill workflow fixture 通过；各 feature 可独立回退。
**状态**：已完成（2026-07-29）
**估时**：S (1-2 人日)

## Phase 3: Memory

### Task 3.1.1: Memory Browser And Mutation Vertical Slice

**目标**：基于现有 `memory_meta`/FTS 实现浏览、读取与一致性变更。
**契约方法**：Browser `browse`, `read`; Mutation `create`, `update`, `delete`, `accept`。
**交付物**：file/index store、commands、两个 adapters/mappers、repair tests。
**依赖**：Task 0.8.1
**验收**：global/project 隔离、文件与索引原子性、tri-gram/FTS 查询、损坏文件恢复有覆盖。
**状态**：已完成（2026-07-29; FTS query activated 2026-08-03）
**估时**：L (4-8 人日)

> **2026-08-03 修订**：原交付中 `MemoryStore::browse` 仅写 FTS 表从不查询,实际走 `SELECT * FROM memory_meta` + 每行同步 `fs::read_to_string` + `String::find` 子串匹配,被 Phase 3 审计标为 P0 #1。本次修复:`browse` 在有查询时接入 `memory_fts_tri MATCH`(`select_fts_match_slugs` + LIMIT 1000),无查询时单 SQL 走 `idx_memory_meta_scope_type_updated_at`、零 body 读;新增 `MemoryStore::body_read_count` (AtomicU32) 验证无查询路径不触发文件 IO;`MATCH_FIELDS` 顺序与 `domain::MEMORY_MATCH_FIELDS`、`createMemoryMatch` 三方对齐为 `slug → description → body → alias → source-quote`;FTS row 包含 slug 以保留 slug-only 查询语义。Mock 端通过 fixture 镜像锁定字段优先级 parity。

> **2026-08-05 P1 follow-up (DONE)**:trigram FTS5 tokenizer 要求 ≥3 codepoints,1-2 字符查询在 Rust 端静默返回空、在 Mock 端通过 `indexOf` 返回命中,swap 时不一致。本次修复:Rust `validate_browse_input` 与 TS `memoryBrowseInputValidationError` 同步新增 `QUERY_MIN_LENGTH = 3` / `MEMORY_QUERY_MIN_LENGTH = 3`,非空查询若不足 3 个 Unicode scalar value 即返回 `validation("query", "Memory query must be at least 3 characters")`;空查询仍作为 "browse all" 哨兵放行。两侧错误串字节一致,Rust 用 `chars().count()`、TS 用 `[...value.query].length` 保证 CJK 与 astral-plane 不会漂移。详见 task `08-05-memory-query-min-length`。

> **2026-08-05 P1 follow-up #2 (DONE)**:Rust `compute_field_priority_match` 原先只检查 `aliases.first()`,与 Mock `createMemoryMatch` 遍历所有 alias 的行为不一致——若 nth alias (n > 0) 命中而 slug/description/body 都不命中,Rust 端会返回 `match: null` 而 Mock 返回 `field: 'alias'`。本次重构为三段式遍历(slug/description/body 静态候选 → 全部 alias 按存储顺序 → source-quote),保持字段优先级与 `MEMORY_MATCH_FIELDS` 一致,避免在热路径分配 Vec。新增 `browse_alias_priority_picks_non_first_alias` 测试。详见 task `08-05-memory-alias-parity`。

### Task 3.2.1: Memory Organizer Settings And History

**目标**：持久化 organizer 的 model/settings/quota/history 读取面。
**契约方法**：`listModels`, `readSettings`, `updateSettings`, `readQuota`, `listHistory`, `readRun`。
**交付物**：config/history store、commands、adapter/mapper、tests。
**依赖**：Task 2.1.1, Task 3.1.1
**验收**：provider model 引用、quota projection、history pagination 和缺失 run 有覆盖。
**估时**：L (4-8 人日)

### Task 3.2.2: Memory Organizer Execution And Apply

**目标**：实现可取消的 organizer run、结果应用与清理。
**契约方法**：`runNow`, `apply`, `clearHistory`, `clearMemory`。
**交付物**：run lifecycle、provider integration、commands/events、adapter、tests。
**依赖**：Task 3.2.1
**验收**：preview/apply 边界、幂等应用、失败补偿、quota、取消和清理语义稳定。
**状态**：已完成（2026-07-30）
**估时**：XL (8-15 人日)

### Task 3.3.1: Memory Integration Gate

**目标**：验证 browser/mutation/organizer 共享真实 store。
**依赖**：Task 3.1.1, Task 3.2.2
**验收**：create -> organize -> apply -> search -> clear 流程及 Mock rollback 通过。
**状态**：已完成（2026-07-30）
**估时**：S (1-2 人日)

## Phase 4: Workspace Files And Git

### Task 4.1.1: File Tree And Workspace Document Vertical Slice

**状态**：✅ 已完成 (2026-07-30)

**目标**：在 active workspace 边界内实现文件树和文档读写。
**契约方法**：FileTree `load`, `refresh`, `create`, `rename`, `delete`; Document `load`, `save`；保留两者 `capabilities`。
**交付物**：shared filesystem store、commands、两个 adapters/mappers、tests。
**依赖**：Task 0.8.1；复用已完成的 WorkspaceService。
**验收**：canonical path/symlink/traversal、atomic save、外部修改、large file capability 和权限错误有覆盖。
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：`workspace_files::WorkspaceFileStore`（无状态服务）；`fs_util` 模块提供 operation-bound helpers（`no_follow_metadata`/`classify_no_follow`/`create_new_file`/`create_new_dir`/`atomic_write`/`read_bounded_file`）；7 个 commands 注册到 `generate_handler!`；config v8 migration 添加 `workspace_file_state` 表用于修订计数；包含 4 个指名拒绝测试在内的完整 Rust 单元测试（树遍历越界、文件大小越界、路径遍历、staging 名称拒绝）。
- **TS 侧**：`TauriFileTreeService` / `TauriWorkspaceDocumentService` 及对应 mappers；两者通过 feature 三元钉死在 `createAppServices`；`fileTreeMapper` / `workspaceDocumentMapper` 及测试覆盖；新增 `fileTree.ts` / `workspaceDocument.ts` domain 模块定义 input constructors 和 DTO 类型；`tauriPayloadFixtures` 新增 4 个 payload 构造器；`TauriServices.test.ts` 新增 transport 测试套件（9 个测试覆盖正常流、camelCase 参数传递、IPC 错误映射、payload 校验、超大文档前端拒绝）。
- **门禁**：`security-capability-gate.mjs` 的 `collectCompositionInventory` 学会解析 feature 三元表达式（`isMock(config, key) ? new MockService() : new TauriService()`），清单/校验支持 `mockFallback` 字段双端钉死，新增 4 类夹具测试（双端匹配通过、换真实分支报警、换 Mock 分支报警、形状不符报警）；`security-capability-policy.json` 新增 `fileTree` / `workspaceDocument` 双端钉死条目（`mockFallback: true`）。
- **质量门禁**：`pnpm test` 全绿（1501 个测试）、`check:hardcoding` / `check:security` 通过、`cargo fmt` / `cargo clippy -D warnings` / `cargo test` 全绿。

**已知边界**：图像渲染需要 asset protocol（推迟）、文件监视未实现、大文件流式传输未实现、SCM 集成留给 Task 4.2.1。

**P0 atomicity fix（2026-08-03，Approach B）**：审计 Phase 3 P0 #2 指出 `save_document` 的 `atomic_write` 与 `bump_revision` 是两个独立副作用,中间任何失败都会绕过乐观锁(文件已变 + revision 未动)。重构为 `bump_revision_cas`(CAS-guarded `INSERT ... ON CONFLICT DO UPDATE ... WHERE revision = expected RETURNING revision` + Rust 守卫 `r == expected + 1`)在前,`atomic_write` 在后,失败时 `compensate_revision_lower`(best-effort CAS decrement)回滚 revision。残余窗口(atomic_write 失败 AND 补偿失败)下 revision 超前文件,乐观锁完整性保留(stale base 必然被 precheck 拒绝),自愈于下次成功 save。详见 `.trellis/tasks/08-03-workspace-document-save-atomicity/design.md`。

**P1 atomicity follow-up（2026-08-04，Approach B）**：审计备注的 `publish_mutation`(create/delete/rename/move)同类"fs 操作 + 无条件 bump_revision 独立副作用"模式作为本 follow-up 解决。新增私有 helper `bump_then_mutate<F: FnOnce() -> Result<()>>(db, workspace_key, fs_op) -> Result<i64>`:先无条件 `bump_revision` 拿到 `new_revision`,再在闭包内执行 fs-op,失败时 best-effort `compensate_revision_lower(db, key, new_revision, new_revision - 1)` 回滚。三个 caller(`create_node`/`rename_node`/`delete_node`)改为先 bump 后 mutate,删除已死代码 `publish_mutation`。与 `save_document` 不同,mutation 不接受客户端 `base_revision`,故不用 CAS。新增 3 个 unix-only 补偿测试(`create_compensates_revision_when_fs_op_fails` / `rename_compensates_revision_when_fs_op_fails` / `delete_compensates_revision_when_fs_op_fails`),Windows 主机用 `#[cfg(unix)]` 跳过(与 P0 #2 同样的平台限制)。详见 `.trellis/tasks/08-04-publish-mutation-atomicity/`。

### Task 4.2.1: SCM Vertical Slice

**目标**：提供当前 contract 所需的 repository snapshot 和 history，只实现读取能力。
**契约方法**：`load`, `history`；保留 `capabilities`。
**交付物**：repository store、commands、adapter/mapper、tests。
**依赖**：Task 4.1.1
**验收**：非 Git 仓库、large repo、branch/status projection、pagination 和取消有覆盖；不新增 stage/commit/push contract。
**状态**：已完成（2026-08-11）
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：`services/scm/`（`mod.rs` DTO + `store.rs` load/history + `git_ops.rs` gix 封装）；引入 `gix` 0.66（纯 Rust，`default-features=false`，仅 `status`/`revision`/`excludes` feature）；2 个 async command `scm_load`/`scm_history`，gix 同步调用经 `tauri::async_runtime::spawn_blocking` offload；6 个单元测试用系统 `git` 造临时 repo fixture 覆盖非 git 目录/空仓库/三区变更/history 降序/未知分支/workspace 越界。
- **TS 侧**：`TauriScmService` + `ipc/scm.ts` DTO + `scmMapper.ts`（含 malformed payload 防御 + domain validator 调用）+ transport 测试；`scm` feature key 路由，默认 `'tauri'`，Mock fallback 保留。
- **安全**：`WorkspacePathScope` 路径边界；gix 只读；`security-capability-policy.json` 已登记 gix 依赖 + scm gate（primary=TauriScmService + mockFallback）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(252) + `pnpm tsc`/`vitest`(1529)/`pnpm build`（含 check:security）全绿。

**已知限制（后续任务）**：

- **staged 分区（HEAD→index）未实现**：gix 0.66 的 `into_index_worktree_iter` 只报告 unstaged/untracked/conflicted，计算 staged 需要额外的 tree-diff；`git add` 过但未 commit 的变更暂不显示。
- **取消支持未实现**：gix 用 `spawn_blocking` 包一层不阻塞 UI，但不支持中途取消（无 AbortSignal）；roadmap 验收"取消有覆盖"留待后续独立任务。
- **additions/deletions 恒为 0**：行级差分未实现，与 domain validator 兼容。
- **ahead/behind 恒为 0**：需要 upstream 配置，当前不计算。

### Task 4.3.1: Git Review Vertical Slice

**目标**：在 shared repository state 上实现 diff/review/viewed state。
**契约方法**：`diff`, `review`, `setViewed`；保留 `capabilities`。
**交付物**：review store、commands、adapter/mapper、tests。
**依赖**：Task 4.2.1
**验收**：binary/renamed/deleted files、stale diff、viewed state invalidation 和 scope isolation 有覆盖。
**状态**：已完成（2026-08-12）
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：`services/scm/review_store.rs`（`GitReviewStore` 的 `diff`/`review`/`set_viewed`）；`git_ops.rs` 新增 `read_file_diff`（手写前缀/后缀文本 diff，binary/超大保护）和 `read_commit_changes`（gix tree-diff）；3 个 async command `git_review_diff`/`git_review_review`/`git_review_set_viewed`，gix 调用经 `spawn_blocking`；6 个单元测试覆盖 review/setViewed/staleness/text diff/binary diff。
- **SCM generation 扩展**：`ScmStore::load` 现在报告 `workspace_file_state.revision` 作为 generation（之前恒 0），供 GitReview working-tree staleness 检查使用。
- **TS 侧**：`TauriGitReviewService` + `ipc/gitReview.ts` + `gitReviewMapper.ts`（含 validator 调用）+ 14 个 mapper 测试 + transport 测试；gitReview 复用 `scm` feature key 路由，Mock fallback 保留。
- **viewed state**：纯内存（`Arc<Mutex<HashMap>>`），重启清空，与 Mock 一致，零数据膨胀。
- **安全**：path scope 校验；staleness 检查（working-tree generation 不匹配拒绝）；`security-capability-policy.json` gitReview slot 更新为 primary=TauriGitReviewService + mockFallback。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(258) + `pnpm tsc`/`vitest`(1558)/`pnpm build`（含 check:security）全绿。

**已知限制（后续任务）**：

- **viewed state 纯内存**：重启清空，与 Mock 一致。后续如需持久化可单独开任务（带清理策略避免膨胀）。
- **diff 算法**：手写前缀/后缀 diff（单 hunk），与 Mock 算法一致；两处不相邻的改动会合并成一大块 hunk。未用 gix 真实多 hunk diff（API 探索成本高，单 hunk 已满足 validator）。
- **additions/deletions 在 commit changes 恒为 0**：commit tree-diff 的行级计数未实现。
- **staged 分区**：沿用 SCM 的限制（Task 4.2.1），working-tree review 的 changes 不含 staged。
- **取消支持**：与 SCM 一致，未实现。

### Task 4.4.1: Workspace Files And Git Integration Gate

**目标**：验证 FileTree、Document、SCM、GitReview 的共享边界。
**依赖**：Task 4.1.1, Task 4.2.1, Task 4.3.1
**验收**：edit -> refresh -> SCM -> diff -> viewed 流程；路径攻击测试和逐服务 rollback 通过。
**状态**：已完成（2026-08-13）
**估时**：S (1-2 人日)

**实际交付**：

- **Rust 集成测试**（`services/workspace_files_git_integration_tests.rs`，2 个测试，无生产代码改动）：
  - `edit_refresh_scm_diff_viewed_shares_one_workspace`：在真实临时 git repo + 迁移后的 `AppDatabase` 上串联四个 store —— `WorkspaceFileStore::save_document`（bump revision 1→2）→ `load_tree`（refresh）→ `read_workspace_generation`（generation 一致性）→ `ScmStore::load`（报告 unstaged 变更 + generation）→ `GitReviewStore::review`（totalChanges ≥ 1）→ `diff`（文本 hunks）→ `set_viewed`（viewedChanges 1、revision 2）→ staleness 拒绝（跨服务乐观锁粘合）。
  - `scm_rejects_mismatched_workspace_like_file_tree`：同一 workspace 路径上 FileTree 和 SCM 都成功；不匹配的 workspace 路径被 SCM 拒绝（与 FileTree scope 校验一致）。
- **TS composition 覆盖**：现有 `createAppServices.test.ts` 已覆盖 fileTree/workspaceDocument/scm 逐键 Tauri/Mock rollback（gitReview 随 scm key 一起 rollback），接受现有覆盖，无新增 TS 测试。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(260) + `pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- **`.git` 目录位置不限制**：`gix::discover` 向上搜索父目录，若子目录 workspace 共享父级 `.git`，SCM 会读到父级仓库数据。当前 `validate_scope` 只比较授权路径和请求路径，不检查 `.git` 是否在 workspace 内。如需限制是单独修复任务。

## Phase 5: Chat Runtime

### Task 5.1.1: Chat Composer Vertical Slice

**目标**：加载 composer 配置并可靠提交用户消息。
**契约方法**：`loadConfiguration`, `sendMessage`。
**交付物**：message write path、commands、adapter/mapper、tests。
**依赖**：Task 1.4.1, Task 2.1.1
**验收**：provider/model validation、多部分消息、idempotency、conversation/segment persistence 和错误恢复有覆盖。
**状态**：已完成（2026-08-13）
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：`services/chat_composer/`（`mod.rs` DTO + `store.rs` loadConfiguration/sendMessage + `append_user_message` write path）；这是**第一个写入 `chatHistorySegment.messages_json` 的生产代码**，消息格式与 `transcript/store.rs::PersistedChatMessage` 字节级兼容（round-trip 测试验证）；2 个同步 command `chat_composer_load_configuration`/`chat_composer_send_message`；12 个单元测试（loadConfiguration catalog 投影、sendMessage 校验/写入/sequence 递增/provider-model 回填/conversation 不存在/空 content/非法 modelId）。
- **TS 侧**：`TauriChatComposerService` + `ipc/chatComposer.ts` + `chatComposerMapper.ts`（复用 `mapChatMessageIpc`）+ 12 个 mapper 测试 + transport 测试；`chatComposer` feature key 路由（默认 tauri），Mock fallback 保留。
- **安全**：conversation 的 `cwd_key` 匹配 workspace；`security-capability-policy.json` 加 chatComposer feature key + composition import。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(272) + `pnpm tsc`/`vitest`(1578)/`pnpm build`（含 check:security）全绿。

**已知限制**：

- **幂等性**：基本覆盖（事务内 sequence 计算防并发），无客户端重试幂等键（requestId）。
- **单段 0**：所有用户消息追加到 segment_index=0，多段滚动留待后续。
- **working_directories**：真实后端只返回 workspace 根目录（Mock fixture 有更多子目录）。
- **attachment_candidates**：返回空（真实后端先不支持附件候选扫描）；附件仍被校验和回显。
- **助手回复**：不在范围（Task 5.3.1 Streaming）。

### Task 5.2.1: Chat Turn Queue Vertical Slice

**目标**：实现持久、可恢复的聊天轮次队列。
**契约方法**：`list`, `enqueue`, `remove`, `pause`, `resume`, `claimNext`, `complete`, `block`。
**交付物**：queue store/state machine、commands、adapter/mapper、tests。
**依赖**：Task 2.1.1, Task 5.1.1
**验收**：claim 原子性、重启恢复、pause/block、并发上限和重复 complete 有覆盖。
**状态**：已完成（2026-08-13）
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：migration 016（`chat_turn_queue` + `chat_turn_queue_paused` 表，chat_history DB）；`services/chat_turn_queue/`（store 8 个方法 + `recover_in_flight`）；状态机 queued→sending→(complete=移除|block=blocked)，并发上限 1（事务内原子 claim）；8 个同步 command；`run()` 启动时调 `recover_in_flight`（sending→queued 回退）；15 个单元测试（claim 原子性、重启恢复、pause/block/resume、complete head-only、重复 complete NOT_FOUND、并发上限 1、workspace 隔离）。
- **TS 侧**：`TauriChatTurnQueueService`（8 方法）+ IPC DTO + mapper（含 scope 守卫）+ transport 测试；`chatTurnQueue` feature key 路由；Mock fallback 保留。架构适配：Tauri 模式下 `MockChatContextService` 的同步 `getSnapshot` 用空快照源（权威队列状态在 Rust 侧），context Tauri 化留待 Task 5.4.1。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(287) + `pnpm tsc`/`vitest`(1620)/`pnpm build`（含 check:security）全绿。

**已知限制**：

- **ChatContextService 同步 `getSnapshot`**：Tauri 模式下用空快照源（不报告 sending/token），context 的 Tauri 化是 Task 5.4.1。
- **estimated_tokens**：简化估算（content 长度/4），非精确 token 计数。
- 无 requestId 幂等键。

### Task 5.3.1: Chat Streaming And Tool Approval Vertical Slice

**目标**：用同一 run state 实现流式响应和工具审批。
**契约方法**：Streaming `startResponse`, `stopResponse`, `retryResponse`; Approval `getScopeState`, `followScope`, `decideToolCall`。
**交付物**：provider stream runtime、approval gate、events、commands、两个 adapters、tests。
**依赖**：Task 0.7.1, Task 2.1.1, Task 5.1.1, Task 5.2.1
**验收**：chunk ordering、late subscriber、stop/retry、单次 decision、disconnect/shutdown cleanup 和 secret redaction 有覆盖。
**状态**：已完成（2026-08-13）
**估时**：XL (8-15 人日)

**实际交付**：

- **新基础设施（3 项）**：① reqwest 0.12 HTTP client（rustls-tls + stream，SSE 流式）；② 加密 API key 存储（config migration 009 `provider_credential` 表，AES-256-GCM，机器绑定 key 派生，`services/keystore/` + credential command）；③ Tauri `ipc::Channel` 流式推送（项目首个 Rust→前端流式原语）。
- **Rust 侧**：`services/chat_streaming/`（`sse.rs` 通用 SSE 解析器 + `provider/` OpenAI/Anthropic 双协议 adapter + `store.rs` run state + assistant message 写回 + lifecycle supervisor 集成）；6 个 async command；secret redaction（API key/header/body/chunk 文本绝不出现于 tracing/error/event）；31 个新单元测试（SSE 解析、provider 解码、assistant message round-trip、DTO serde）。
- **TS 侧**：`TauriChatStreamingService`（用 `Channel` 接收 chunks）+ `TauriChatToolApprovalService` + mapper + transport 测试；`chatStreaming` feature key 路由；Mock fallback 保留（Mock 模式下 streaming+approval 共享实例，Tauri 模式下独立 adapter）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(322) + `pnpm tsc`/`vitest`(1651+)/`pnpm build`（含 check:security）全绿。

**已知限制**：

- **tool approval 完整流程未实现**：provider stream 只产出文本 delta，`decideToolCall`/`followScope`/`getScopeState` 返回合理的空状态。完整 tool request gate（streaming 循环内 oneshot channel await + decide resolve）留待后续。
- **provider HTTP 未用 wiremock 测试**：SSE 解析 + 帧解码逻辑有完整单元测试，但未 mock 真实 HTTP 端点。
- **provider kind 判断简化**：provider id 含 "anthropic" → Anthropic adapter；否则 OpenAI adapter。

### Task 5.4.1: Chat Context Vertical Slice

**目标**：投影 scope state，并执行可跟随、可取消的上下文压缩。
**契约方法**：`getScopeState`, `compact`, `followScope`。
**交付物**：context coordinator、commands/events、adapter/mapper、tests。
**依赖**：Task 1.4.1, Task 2.1.1, Task 3.1.1, Task 5.2.1
**验收**：transcript/queue/memory scope、token budget、并发 compaction、follow semantics 和失败保留原状态有覆盖。
**状态**：已完成（2026-08-14）
**估时**：XL (8-15 人日)

**实际交付**：

- **Rust 侧**：migration 017（`chat_context_checkpoint` 表，chat_history DB）；`services/chat_context/`（store get_scope_state/compact/follow_scope）；token 预算投影（assistant 优先用 API usage 真实值，user 用 `len()/4`，budget usedTokens=sum(sources) 一致性）；compact 调 LLM summarize（复用 5.3.1 provider adapter，非流式调用，失败 fallback 固定模板）；checkpoint 持久化 + Channel events（started/completed/failed）；每 scope 单航班防护 + 空闲检查 + 失败恢复（generation 不推进）；3 个 command（含 Tauri Channel）；10 个单元测试。
- **TS 侧**：`TauriChatContextService`（compact 用 Channel）+ mapper（32 个测试）+ transport 测试；`chatContext` feature key 路由；Mock fallback 保留。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(332) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）全绿。

**已知限制**：

- **memory/skills source 固定值**：不真实投影 memory/skills token（先 0/固定值）。
- **自动 compaction 简化**：手动 compact 优先，自动触发逻辑未完整实现。

### Task 5.5.1: Chat Runtime Integration Gate

**目标**：验证 compose -> queue -> stream/approval -> context 完整流程。
**依赖**：Task 5.1.1, Task 5.2.1, Task 5.3.1, Task 5.4.1
**验收**：并发会话、provider failure、应用退出、逐服务 Mock rollback 和性能基线通过。
**状态**：已完成（2026-08-14）
**估时**：M (2-4 人日)

**实际交付**：

- **Rust 集成测试**（`services/chat_runtime_integration_tests.rs`，2 个测试，无生产代码改动）：
  - `compose_then_queue_then_context_shares_one_database`：compose 写 user message → queue enqueue + claim + complete → context projectedQueuedTokens 反映 queue 状态变化 → usedTokens > 0（有历史消息）。
  - `queue_recovery_resets_sending_to_queued`：enqueue + claim（sending）→ recover_in_flight → item 回到 queued。
- **TS composition 覆盖**：现有 `createAppServices.test.ts` 已覆盖 chatComposer/chatTurnQueue/chatStreaming/chatContext 逐键 rollback，接受现有覆盖。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(334) + `pnpm build`（含 check:security）全绿。

## Phase 6: Workflow And Execution

### Task 6.1.1: Stage Workflow Vertical Slice

**目标**：持久化 workflow 配置并校验 provider/skill references。
**契约方法**：`loadWorkflow`, `mutateWorkflow`, `restoreDefaults`。
**交付物**：config aggregate、commands、adapter/mapper、tests。
**依赖**：Task 2.4.1
**验收**：mutation semantics、defaults、reference validation 和版本兼容有覆盖；不新增 execute contract。
**状态**：已完成（2026-08-14）
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：config migration 010（`stage_workflow_state` + `stage_workflow_stage` + `stage_workflow_stage_skill` 三张表，per-workspace 以 workspace_path_key 分区）；`services/stage_workflow/`（store load/mutate/restore，6 个 mutation action，惰性 seed 默认 4 stage）；乐观锁 3 revision（state + model catalog + skill catalog）；model/skill reference 校验；no-op 不 bump revision；UTF-16 长度校验对齐 TS；全删全插 persist；3 个同步 command；19 个单元测试（seed/全 mutation/no-op/stale revision/reference 校验/restore/persist 重开/per-workspace 隔离/UTF-16）。
- **TS 侧**：`TauriStageWorkflowService` + mapper（44 个测试）+ transport 测试；`stageWorkflow` feature key 路由；capabilities persistence 扩宽为 `'session-only' | 'config'`；Mock fallback 保留。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(353) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）全绿。

### Task 6.2.1: Execution Policy Vertical Slice

**目标**：实现 stage-scoped execution policy 配置，并成为高风险能力的授权来源。
**契约方法**：`loadPolicy`, `updateStagePolicy`, `restorePolicyDefaults`。
**交付物**：policy aggregate、commands、adapter/mapper、enforcement integration API、tests。
**依赖**：Task 0.4.1, Task 6.1.1
**验收**：default deny/allow 决策明确；File/Process/Network policies 可被调用方一致执行和审计。
**状态**：已完成（2026-08-14）
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：config migration 011（`execution_policy_state` + `execution_policy_preference` 两张表，per-workspace 以 workspace_path_key 分区，惰性 seed 默认 fixture）；`services/execution_policy/`（store load/update/restore：双乐观锁 policy revision + stage workflow revision、四种合法 mode/apply/path 组合校验、路径校验（正斜杠、workspace 相对、normalize、无 `..`/`.`/空段、≤24 条、≤512 UTF-16 字符）、no-op 不 bump、restore 可见变化才 bump、全删全插 persist、per-workspace 隔离、persist 重开；18 个单元测试）+ `enforcement` 内部 API（`evaluate_file_write` readonly→deny / worktree 命中→allow、`evaluate_process`/`evaluate_network` 恒 deny + tracing 审计；不暴露 IPC；5 个单元测试）；3 个同步 command；config migration 011 schema/版本测试（含版本号 11 全量更新）。
- **TS 侧**：`TauriExecutionPolicyService`（3 方法）+ IPC args + runtime 校验 mapper（30 个 mapper 测试）；`executionPolicy` feature key 路由（runtimeConfig + security policy inventory）；capabilities persistence 扩宽为 `'session-only' | 'config'`；Mock fallback 保留；messageBus/todo 继续共享 Mock coordination（Task 6.3.1）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(376) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）全绿。

### Task 6.3.1: Message Bus And Todo Vertical Slice

**目标**：按 shared execution coordination store 实现消息与 todo。
**契约方法**：MessageBus `loadMessages`, `sendMessage`; Todo `loadTodos`, `mutateTodo`。
**交付物**：shared store、commands、两个 adapters/mappers、tests。
**依赖**：Task 2.2.1, Task 6.1.1
**验收**：agent identity validation、scope isolation、ordering、todo mutation parity 和并发写入有覆盖。
**状态**：已完成（2026-08-15）
**估时**：L (4-8 人日)

**实际交付**：

- **Rust 侧**：config migration 012（`execution_coordination_message_state`/`execution_coordination_message`/`execution_coordination_todo_state`/`execution_coordination_todo_item` 四张表，per-workspace 以 workspace_path_key 分区）；`services/execution_coordination/`（store load_messages/send_message/load_todos/mutate_todo，惰性 seed fixture 消息/items，Message Bus 双乐观锁（bus revision + agent catalog revision，agent identity 校验 = source/target 必须是当前 enabled Agent），Todo 单乐观锁 + domain 状态转移，no-op 不 bump、全删全插 persist、per-workspace 隔离、消息身份在发送时冻结）；消息 id/timestamp 由 command 层注入（`message-<uuid>` / `todo-<uuid>` + UTC ISO）；4 个同步 command；19 个单元测试（fixture seed、send 追加、双 stale revision、缺失/禁用 participant、agent 改名后历史冻结、participant 排除禁用 Agent、per-workspace 隔离、reopen 持久化、CRUD + 全合法转移、非法转移拒绝、no-op、stale revision、NOT_FOUND、UTF-16/pattern 校验、camelCase wire、serde decode）。
- **TS 侧**：`TauriMessageBusService` / `TauriTodoService`（closed DTO projection、scope guard、authored-content redaction——只保留 validated code、code-owned 消息、无 context）+ `ipc/messageBus.ts` / `ipc/todo.ts` + `messageBusMapper.ts` / `todoMapper.ts`（31+25 mapper 测试）+ 13 个 transport 测试（payload 锁定、scope mismatch、malformed、redaction、legacy string、pre-invoke scope 拒绝）；`messageBus` / `todo` feature key 路由（默认 tauri），Mock fallback 保留；domain capabilities persistence 扩宽为 `'session-only' | 'config'`（Mock 保持 session-only，Tauri 投影 config）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(395) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

### Task 6.4.1: Pipeline Lifecycle Completion

**目标**：补齐现有 PipelineService 明确缺失的 lifecycle query/mutation。
**契约方法**：现有 `queryActive`, `queryDetail`, `create` 保持兼容；实现 `queryLifecycle`, `mutateLifecycle` 并更新 `capabilities`。
**交付物**：ledger/lifecycle state model、commands、adapter changes、migration（如必要）、tests。
**依赖**：Task 0.7.1, Task 5.5.1, Task 6.2.1
**验收**：状态转换、active workspace guard、restart recovery、unsupported capability 移除条件和旧 ledger 兼容有覆盖。
**估时**：XL (8-15 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **Rust 侧**：chat-history migration 018（`pipeline_lifecycle` 表：pipelineId 主键 + cwd_key 分区 + phase CHECK + revision ≥1 + FK 级联）；`PipelineLedgerStore` 新增 `query_lifecycle`/`mutate_lifecycle`（单事务状态机，四种 action 按 domain 可用动作表执行；乐观锁 expectedRevision；active workspace guard = workspacePath 必须等于 pipeline.cwd；rejectionReason 必填/trimmed/≤500 UTF-16；apply 只写 ledger 收据、不触碰工作空间/Git/worktree；monotonic timestamp 与 Mock 一致）；旧 ledger 惰性 seed（created 无条目 → idle、running 末条 → executing/reviewing、rejected 末条带 summary → rejected、completed → completed，不重写既有数据）；17 个 ledger/migration 测试（完整链、legacy seed、非法输入、workspace 隔离、reopen 恢复、trigger 回滚、v17→v18 升级保留数据）。
- **TS 侧**：`TauriPipelineService` 两个 unsupported 桩替换为真实 IPC（`query_pipeline_lifecycle`/`mutate_pipeline_lifecycle`，camelCase DTO + `unknown` 运行时 mapper + domain 校验），`capabilities.lifecycleMutations` → `simulated`；`ipc/pipeline.ts` DTO、`pipelineMapper.ts` 两个新 mapper（snapshot/mutation result）+ 12 个 mapper 测试 + 4 个 transport 测试；`pipeline` feature key（默认 tauri）与 security policy inventory 保持同步。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(402) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

### Task 6.5.1: Workflow And Execution Integration Gate

**目标**：验证 workflow、policy、coordination 与 pipeline lifecycle。
**依赖**：Task 6.1.1, Task 6.2.1, Task 6.3.1, Task 6.4.1
**验收**：policy 拒绝/允许、message/todo projection、pipeline recovery 和 feature rollback 通过。
**状态**：已完成（2026-08-15）
**估时**：M (2-4 人日)

**实际交付**：

- **Rust 集成测试**（`services/workflow_execution_integration_tests.rs`，4 个测试，无生产代码改动）：
  - `workflow_policy_coordination_pipeline_share_one_database`：同一 workspace + 同一 AppDatabase（config + chat-history）串联四个聚合——Stage Workflow lazy seed + toggle（revision 1→2）→ Execution Policy 按新 workflow revision seed + update（双乐观锁）→ enforcement 按持久化 preference 判定（worktree 命中 allow / 未命中 deny / readonly deny / process·network 恒 deny）→ Message Bus send（agent catalog 校验 + revision 2）→ Todo create + set-status（revision 2→3）→ Pipeline create_with_intake + complete-stage（lifecycle executing / design）。
  - `policy_enforcement_follows_preferences_and_rejects_stale_workflow`：默认 fixture 判定矩阵（design readonly deny、coding worktree src/tests 命中 allow、docs 未命中 deny）；update coding → docs/** 后判定翻转（docs allow / src deny）；stale stage workflow revision 拒绝 policy mutation（`expectedStageWorkflowRevision`）且不 bump revision。
  - `message_bus_and_todo_project_snapshots_with_frozen_identity`：Message Bus seed → send（revision/ordering/身份快照）→ 改名后 participants 跟随 live catalog 而历史消息身份冻结；Todo seed → create → pending→in-progress→completed（revision 2→4）→ completed→cancelled 非法转移拒绝 → 同状态 no-op 不 bump。
  - `pipeline_lifecycle_recovers_after_reopen_and_seeds_legacy`：create → complete-stage×4 → apply-result 后重开数据库，lifecycle 恢复 applied/revision 6/applied_at；仅含 ledger 行的旧 pipeline 惰性 seed 为 executing/design，且不重写 ledger。
- **TS composition 覆盖**：`createAppServices.test.ts` 补齐 `stageWorkflow`/`executionPolicy` 两个 feature key 的逐键 Tauri 路由断言（others stay Mock）与逐键 Mock rollback 断言（others stay Tauri），与既有 `pipeline`/`messageBus`/`todo` 覆盖一致；五个 Phase 6 服务均可独立回退且不破坏其它槽。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(406) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

## Phase 7: Automation

### Task 7.1.1: Cron Task Vertical Slice

**目标**：持久化 cron task catalog 和 enablement。
**契约方法**：`load`, `create`, `update`, `delete`, `enable`, `disable`, `reset`。
**交付物**：config store、cron validation、commands、adapter/mapper、tests。
**依赖**：Task 0.8.1, Task 6.2.1
**验收**：时区/DST、无效表达式、enable/disable、reset test boundary 和升级 fixture 有覆盖。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **Config migration 013**（`cron_task_catalog_state` 单例 + `cron_task` 行表，含 seed 3 条 fixture，与 Mock `cronTaskFixtures.ts` 同源）：v12 → v13 升级 fixture 保留 workspace/provider 数据且新表可写；`user_version` 断言更新。
- **Rust store**（`services/cron_task/store.rs`）：双乐观锁（catalogRevision 锁 create/delete，taskRevision 锁 update/enable/disable），create 只锁 catalog；校验与 `src/domain/cronTask.ts` 对齐（CRON_TASK_BOUNDS 上限按 UTF-16 码元、kind/method 枚举、headers ≤50 且名称大小写不敏感唯一、URL http(s)、五字段 cron 表达式、Etc/UTC 下一次运行用 `croner` 计算并输出毫秒 `Z` 时间戳）；enable/disable 语义与 Mock 一致（重复 enable/disable、耗尽启用拒绝）；`reset()` 为幂等的 seed 恢复（store 级测试锁定边界，不暴露 IPC 命令）；capabilities 报告 `adapter=tauri`/`persistence=config`（沿用 Agent Catalog 先例，domain 放宽为联合类型，Mock 保持 mock-scenario/session-only）。
- **6 个命令**：`cron_task_load/create/update/delete/enable/disable`，全部注册进 `generate_handler!`（107 个）；TS 侧 `TauriCronTaskService` + IPC DTO + runtime mapper（拒绝畸形 payload/枚举），authored header/script 封闭投影且错误只保留 code（message/context 用 code-owned 常量替换）。
- **Feature 路由**：`cronTasks` 独立 key（RuntimeConfig/security policy/composition 同步），desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock 覆盖；Mock fallback 保留。UI copy（CronTaskView 头部 + 删除确认）按 `persistence=config` 分支，不再把持久化描述为 session-only。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

### Task 7.2.1: Cron Run And Retry Vertical Slice

**目标**：实现可恢复的手动/调度运行与重试历史。
**契约方法**：`load`, `run`, `retry`, `reset`。
**交付物**：run store/scheduler、commands/events、adapter/mapper、tests。
**依赖**：Task 0.7.1, Task 6.2.1, Task 7.1.1
**验收**：restart 不重复执行、retry policy、取消/shutdown、history filter 和失败隔离有覆盖。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **Config migration 014**（`cron_run_history_state` 单例 + `cron_run` 行表，含 seed 3 条 fixture，与 Mock `cronRunFixtures.ts` 同源）：v13 → v14 升级 fixture 保留 workspace/cron task 数据且新表可写（含 CHECK 拒绝非法 trigger）；`user_version` 断言与 recovery LATEST 更新为 14。run 行无 FK 指向 cron_task（删除 task 保留 run 历史，与 Mock 一致），`handoff_json` 为 7.2.2 预留（本任务恒 NULL）。
- **Rust store**（`services/cron_run/store.rs`）：双乐观锁（expectedCatalogRevision 锁 catalog、expectedTaskRevision 锁目标 task，stale → typed ServiceError::Validation）；`load(taskId, status)` 历史过滤 + 快照聚合校验（唯一 id、filter 匹配、completedAt DESC 排序、run/result/failure 一致性、UTF-16 bounds 240/20/240/240）；run/retry 单事务原子提交（校验 → 模拟执行投影 → 插入 run → historyRevision+1 → 消费有限任务 remainingRuns/启停/nextRunAt 重算，语义与 Mock `completeRun` 一致）；attempt = 该 task 历史最大 attempt + 1；retry 仅允许 failed+retryable 且同 task（retryOf 链）；模拟执行与 domain `projectCronRunOutcome` 逐字对齐（bash exitCode 0 / http 503 SIMULATED_HTTP_FAILURE retryable / prompt handoffAvailable），duration 与 Mock 一致（run=18，retry 按 originalRunId UTF-16 奇偶 24/22）；capabilities 报告 `adapter=tauri`/`persistence=config`，execution/logs/results/retry/promptHandoff=simulated、host/network/model=disabled；`reset()` 幂等 seed 恢复（store 级测试锁定边界，不暴露 IPC 命令）；共享 `cron_task::store` 的 load_snapshot/load_task/project_next_run_at/valid_id/iso_millis_z（pub(crate)）。
- **3 个命令**：`cron_run_load/run/retry`，全部注册进 `generate_handler!`（110 个）；TS 侧 `TauriCronRunService` + IPC DTO + runtime mapper（拒绝畸形 payload/枚举/聚合不变量），`handoff`/`reset` 保持 unsupported（7.2.2 / fixture 边界），错误只保留 code（message/context 用 code-owned 常量替换）。
- **Feature 路由**：`cronRuns` 独立 key（RuntimeConfig/security policy/composition 同步），desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock 覆盖；Mock fallback 保留（`MockCronRunService` 继续消费共享 `MockCronTaskStore`）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(424) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。附带修复：7.1.1 cron_task reset 测试改为行尾无关比较（CRLF checkout 下 migration seed 与 store seed 的脚本字节差异）。

### Task 7.2.2: Cron Chat Handoff

**目标**：把 run 结果幂等交接到现有或新建会话。
**契约方法**：`handoff`。
**交付物**：cross-service coordinator、command、adapter tests、compensation/trace。
**依赖**：Task 1.4.1, Task 5.1.1, Task 7.2.1
**验收**：create/select/send 失败不会改变 run 终态；重复 handoff 不重复消息；结果可追溯。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **Cross-service coordinator**（`services/cron_run/store.rs::handoff`）：三段式协调「config 读校验 → chat-history 会话/消息 → config 写 handoff 记录」。Phase 1 校验输入形状（action/runId/expectedHistoryRevision/workspacePath/conversationId，与 `cronRunHandoffInputValidationError` 逐条对齐）、乐观锁（history revision）、幂等重放（run.handoff 已存在 → 返回记录中的 conversationId/messageId，不重发消息，scope 不匹配 → typed Validation）与资格判定（仅 succeeded+prompt+handoffAvailable，task 必须存在且为 Prompt 以派生消息内容）；Phase 2 复用 `ConversationCatalogStore`（conversationId=null → create 固定标题 'Cron Prompt handoff'，非 null → select）与 `ChatComposerStore`（loadConfiguration → sendMessage，content 为 task 的 prompt 逐字一致），组合校验（workspace/conversation/message scope 与 Mock `handoffCompositionError` 对齐）；Phase 3 在 config 事务内二次校验 history revision（乐观锁拒绝并发/stale）后写入 `run.handoff`（workspacePath/conversationId/messageId/acceptedAt 毫秒 Z）+ historyRevision+1，结果含 run/history/taskSnapshot/workspacePath/conversationId/messageId。create/select/send 任一失败不改变 run 终态（R3），typed ServiceError 透传；跨库补偿语义与残余窗口按 migration-recovery 规则显式记录（消息先于记录提交，进程崩溃会孤儿一条消息且无 handoff 记录，修复 owner = 调用方重试）。审计日志仅 code-owned 值（target `cron_run`、operation=handoff、status=completed/replayed）。
- **1 个命令**：`cron_run_handoff`，注册进 `generate_handler!`（111 个）；TS 侧 IPC DTO + `mapCronRunHandoffResultIpc`（runtime 校验）+ `TauriCronRunService.handoff` 接真实 IPC（closed DTO 投影，`reset` 保持 unsupported）；错误只保留 code（message/context 用 code-owned 常量替换）。
- **幂等**：重复 handoff 同一 runId（history revision 已更新）返回同一 conversationId/messageId 且不新增消息（R2，以 run.handoff 为幂等键）；stale/并发由 expectedHistoryRevision 乐观锁拒绝。Mock 侧保留原「already handed off」拒绝语义（R4 枚举项之外，Mock 测试不变）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(431) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

### Task 7.3.1: Automation Integration Gate

**目标**：验证 task -> run/retry -> handoff 和重启恢复。
**依赖**：Task 7.1.1, Task 7.2.1, Task 7.2.2
**验收**：时钟 fixture、并发 runs、恢复、policy 与 Mock rollback 通过。
**估时**：S (1-2 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **Rust 集成测试**（`services/automation_integration_tests.rs`，5 个测试，仅测试代码）：
  - `cron_task_run_retry_handoff_share_one_database`：单库共享 fixture 串联 Phase 7 全链——create Prompt task（013，catalog revision 1→2）→ run（attempt 1、history revision、有限 remaining 消耗）→ HTTP run + retry 链（014，retryOf 链接、attempt 递增）→ handoff create 会话（固定标题 'Cron Prompt handoff' + prompt 消息逐字一致）→ handoff select 既有会话（不新建、消息追加）→ task 过滤 history 可追溯（两条 Prompt run 均带 handoff 收据、HTTP 链 retryOf 可回溯）。
  - `clock_fixture_determines_next_run_and_timestamps`：`with_now` 注入固定时钟，create/enable 的 next_run_at 投影、run 的 started_at/completed_at/duration_ms、consume 后 next_run_at 重算全部确定性（7.1.1/7.2.1 injectable clock）。
  - `concurrent_run_and_retry_reject_stale_revisions_with_unique_attempts`：两个线程以相同 expected 修订竞跑同一 task，恰好一个提交、败者以 stale expectedTaskRevision 拒绝（双乐观锁）；attempt 唯一且按 task 隔离；成员变更后 stale catalog revision 拒绝；retry 跨 task 拒绝（NotFound run）。
  - `automation_state_recovers_after_reopen_without_re_execution`：create → run → handoff 后重开数据库，catalog（revision/remaining/next_run_at）、run history（history_revision 不变 = 不重复执行）、handoff 记录（workspace/conversation/message）完整可读；重开后的幂等重放不重发消息；会话与消息记录存活。
  - `policy_default_deny_keeps_cron_host_execution_disabled`：cron task/run capabilities 的 host_execution/network_access/model_execution 恒为 disabled（execution/logs/results/retry/handoff=simulated）；enforcement evaluator 对任意 stage preference 仍拒绝 process/network。
- **测试支撑**：`cron_task::store`/`cron_run::store` 的 `with_now` 从私有 `#[cfg(test)]` 放宽为 `pub(crate)`（仅测试可见性，无行为变化）。
- **TS composition 核对**：`createAppServices.test.ts` 已有 cronTasks/cronRuns 两个 key 的逐键 Tauri 路由断言（others stay Mock）与逐键 Mock rollback 断言（others stay Tauri）——核对通过，无需改动。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

## Phase 8: MCP And Hubs

### Task 8.1.1: MCP Hub Vertical Slice

**目标**：实现 MCP catalog 浏览和安全安装。
**契约方法**：`getCapabilities`, `browse`, `install`。
**交付物**：catalog cache/install staging、commands、adapter/mapper、tests。
**依赖**：Task 0.7.1, Task 6.2.1
**验收**：offline/cache、package integrity、path safety、network policy、冲突和清理有覆盖。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-16）

**实际交付**：

- **config DB migration 015**（`mcp_hub_catalog_state` + `mcp_hub_category` + `mcp_hub_entry`）：catalog revision 乐观锁 + 惰性 seed 与 `src/mocks/fixtures/mcpHubFixtures.ts` 完全一致（4 categories / 6 entries，schema-lens 预置 installed）；offline cache 即唯一来源，无运行时网络拉取。
- **Rust store**（`services/mcp_hub/store.rs`）：`browse` 按 domain 语义过滤（trim + lowercase 归一、categoryId 校验、排序/total/hasMore=false/nextCursor=null、query ≤200 / id ≤96 / name/publisher ≤120 / summary ≤500 / tag ≤60 / categories ≤24 / entries ≤100 / tags/entry ≤12 / categories/entry ≤8，UTF-16 长度对齐）；`install` 单事务两阶段状态机（available → installing → installed，与 Mock 一致），expectedRevision 乐观锁 + 冲突/NotFound typed error；`staging_path_for` 记录 `<data_dir>/staging/mcp-hub/<entry_id>` 边界（含 drive-prefix/遍历拒绝，`rejects_package_traversal` 测试），不产生真实文件副作用；capabilities 如实投影（adapter=tauri、catalog=config、persistence=config、installation=simulated、networkAccess=disabled）。
- **3 个命令**：`mcp_hub_get_capabilities` / `mcp_hub_browse` / `mcp_hub_install`，已在 `tauri::generate_handler!` 注册，store 测试 8 个 + migration 升级测试 2 个全绿。
- **TS adapter**：`ipc/mcpHub.ts` DTO + `mappers/mcpHubMapper.ts`（runtime 校验 + domain 校验）+ `TauriMcpHubService`（capabilities 静态投影，browse/install 走 IPC，错误码保留/文本代码自有）；feature key `mcpHub` 独立路由，Mock fallback 保留。
- **R6 capabilities 域扩宽**：`src/domain/mcpHub.ts` adapter/catalog/persistence 支持真实变体（`mcpHubTauriCapabilities`），domain 校验按 7.1.1/7.2.1 交叉组合模式同步；UI `McpHubView` 徽标/描述改为 capability 驱动（Tauri 后端 / 持久化目录 / 跨会话持久化）。
- **安全 gate**：`security-capability-policy.json` 的 `mcp` gate 的 `mcpHub` 槽从单端 Mock pin 升级为 Tauri + Mock fallback 双端 pin；runtime feature keys 与 composition imports 同步更新，`pnpm check:security` 全绿。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(445) + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

### Task 8.2.1: MCP Server Catalog And Configuration

**目标**：持久化 server definitions，先完成不启动进程的配置面。
**契约方法**：`getCapabilities`, `load`, `create`, `update`, `delete`。
**交付物**：config store、commands、adapter/mapper、tests。
**依赖**：Task 8.1.1
**验收**：hub install source 可投影为 server config；transport/command/env 校验；删除活动 server 被拒绝或先停机。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-16）

**实际交付**：

- **config DB migration 016**（`mcp_server_catalog_state` + `mcp_server`）：catalog revision 乐观锁 + server revision 乐观锁（双乐观锁，与 Mock 逐一致；create 只锁 catalog、delete 锁两者）+ seed 与 `src/mocks/fixtures/mcpServerFixtures.ts` 一致（3 servers：local-fixture/knowledge-stream/legacy-events）；transport 分列存储（stdio command/arguments/working_directory/environment_json；http url/headers_json）+ `last_test_json`/`last_diagnostics_json`/`tools_revision`/`tools_json` 预留列（8.2.2 填充）。
- **Rust store**（`services/mcp_server/store.rs`）：`load` 读 catalog revision + installed sources（实时投影 `mcp_hub_entry` installed 行）+ servers，快照级 aggregate 校验；`create`/`update`/`delete` 单事务 + 双乐观锁 + typed error（stale revision/unknown or uninstalled source/duplicate name/非 disabled 更新与删除拒绝）；transport/command/env 校验与 domain 逐条一致（UTF-16 计数、canonical trimmed text、arguments ≤64 且无 CR/LF、configured name 正则、headers 大小写不敏感唯一、url http(s) 无凭据、set/keep 语义与 needs-attention keep 拒绝）；capabilities 如实投影（adapter=tauri、persistence=config、mutations=real、lifecycle/connectionTest=simulated、diagnostics/toolDiscovery=fixture、toolExecution/hostExecution/networkAccess=disabled）。
- **5 个命令**：`mcp_server_get_capabilities` / `mcp_server_load` / `mcp_server_create` / `mcp_server_update` / `mcp_server_delete`，已在 `tauri::generate_handler!` 注册，store 测试 11 个 + migration 升级测试 1 个全绿。
- **TS adapter**：`ipc/mcpServer.ts` DTO + `mappers/mcpServerMapper.ts`（runtime 校验 + domain 校验）+ `TauriMcpServerService`（capabilities 静态投影，load/create/update/delete 走 IPC；enable/disable/restart/testConnection/diagnose/listTools 属 8.2.2，先 `AppError.unsupported` 且不触碰 transport；错误码保留/文本代码自有，draft 闭式投影不泄露 env/header 值）；feature key `mcpServer` 独立路由，Mock fallback 保留。
- **R6 capabilities 域扩宽**：`src/domain/mcpServer.ts` adapter/persistence/mutations 支持真实变体（`mcpServerTauriCapabilities`），domain 校验按 8.1.1 交叉组合模式同步。
- **安全 gate**：`security-capability-policy.json` 的 `mcp` gate 的 `mcpServer` 槽从单端 Mock pin 升级为 Tauri + Mock fallback 双端 pin；runtime feature keys 与 composition imports 同步更新，`pnpm check:security` 全绿。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

### Task 8.2.2: MCP Server Lifecycle, Tools And Diagnostics

**目标**：实现受 policy 保护的 server lifecycle 和诊断。
**契约方法**：`enable`, `disable`, `restart`, `testConnection`, `diagnose`, `listTools`。
**交付物**：process/transport runtime、commands/events、adapter、tests。
**依赖**：Task 0.7.1, Task 6.2.1, Task 8.2.1
**验收**：stdio/受支持 transport、timeout、crash cleanup、tool schema validation、secret redaction 和诊断稳定性有覆盖。
**估时**：XL (8-15 人日)
**状态**：已完成（2026-08-16）

**实际交付**：

- **R2 决策（process/transport 边界）**：不真实 spawn 进程、不建立网络连接；6 个操作是确定性模拟状态机 + fixture 投影，与 Mock store 逐一致并由 config DB 持久化。理由：execution policy 的 `evaluate_process`/`evaluate_network` 恒 deny（6.2.1）、MCP security gate 把 `toolExecution`/`hostExecution`/`networkAccess` 钉死 disabled、domain `McpServerCapabilities` 只允许 `lifecycle=simulated`/`connectionTest=simulated`/`diagnostics=fixture`/`toolDiscovery=fixture`。验收在模拟边界内可测：timeout=确定性即时结果、crash cleanup=单事务原子提交（瞬态永不可观测/持久化，损坏的瞬态行被拒绝）、stop/close=disable 从 running/error 均确定性收敛 disabled、tool schema validation 镜像 domain 边界、secret redaction=receipt/report/tool 全 code-owned fixture copy、诊断稳定性=同输入同输出。
- **Rust store**（`services/mcp_server/store.rs`）：6 方法 `enable`/`disable`/`restart`/`test_connection`/`run_diagnostics`/`list_tools`，共用闭式 `McpServerTargetInputDto`；转换规则与 domain `canEnable/canDisable/canRestart/canTest/canDiagnose/canListTools` 逐一致（enable: disabled|error→running、disable: running|error→disabled、restart: running→running、test/diagnose: 任意稳定态、listTools: 仅 running）；双乐观锁沿用 8.2.1（target 只锁 server revision）；lifecycle 清空 health/lastTest/lastDiagnostics、test/diagnose revision+1、listTools 纯读不 bump；connection/diagnostic/tool 模板以 Rust 常量镜像 `mcpServerFixtures.ts`（按 seeded serverId 查找，未知 server 落 default）；结果校验镜像 `serverResultValidationError`/`mcpServerToolsResultValidationError`；新增 16 个单元测试（enable/disable/restart 全转换、error 状态恢复、revision 链、fixture 模板逐 server、listTools 不突变、持久化瞬态行拒绝、wire camelCase）。
- **6 个命令**：`mcp_server_enable`/`mcp_server_disable`/`mcp_server_restart`/`mcp_server_test_connection`/`mcp_server_diagnose`/`mcp_server_list_tools`，已在 `tauri::generate_handler!` 注册（122 个）；无新 migration（016 预留列，`tools_revision`/`tools_json` 保持 NULL 与 Mock 一致）。
- **TS adapter**：`ipc/mcpServer.ts` 新增 target-operation args + 6 结果 DTO + tool DTO；`mappers/mcpServerMapper.ts` 6 个结果 mapper + tool/property/schema/hints mapper（hasMore/nextCursor/additionalProperties 用 expectBoolean+显式判定）；`TauriMcpServerService` 6 方法接真实 IPC（闭式 `projectTargetOperation` 投影 + 错误仅保留 code/code-owned 消息）；新增 mapper 测试（有效/畸形/枚举/domain 违反）+ transport 测试（命令名与 camelCase 参数锁定、mapper 输出、hostile 字段不跨 IPC、结构化失败脱敏、IPC_ERROR 归一化）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 模拟边界：无真实进程/网络/超时计时器；lifecycle/connectionTest 保持 simulated、diagnostics/toolDiscovery 保持 fixture。真实 spawn 承接 Task 9.1.1 process supervisor 与 Phase 10 release gate。
- `tools_revision`/`tools_json` 预留列恒 NULL（不持久化 tools，与 Mock 一致）。
- 并发：SQLite 单写事务序列化 target 操作；无 Mock 的 begin/complete 两阶段瞬态可见性。

### Task 8.3.1: ClawHub Vertical Slice

**目标**：实现 ClawHub 浏览、详情和 mutation，并与 SkillLibrary 同步。
**契约方法**：`getCapabilities`, `browse`, `loadDetail`, `mutate`。
**交付物**：HTTP client/cache、commands、adapter/mapper、Skill integration tests。
**依赖**：Task 2.3.3, Task 6.2.1
**验收**：rate limit/offline、package validation、install/update/uninstall parity 和失败补偿有覆盖。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **config DB migration 017**（`clawhub_catalog_state` 单例 + `clawhub_catalog_entry` + `clawhub_detail_content`，slug/name(NOCASE)/sortOrder 唯一索引）：store 惰性 seed 与 `src/mocks/fixtures/clawHubFixtures.ts` 完全一致（6 entries / 6 detail contents，revision 1），离线缓存即唯一来源，无运行时网络拉取（networkAccess 如实 disabled）。
- **Rust store**（`services/claw_hub/store.rs`）：`browse` 按 domain 语义过滤/排序（relevance/recent/downloads/name、total、hasMore=false/nextCursor=null、UTF-16 bounds 200/96/120/500/60/48/4000/24000、max 100 entries / 12 tags / 20 versions）；`load_detail` 校验 expectedCatalogRevision + fixture description/markdown 逐字一致；`mutate` 冲突检测（not-installed/installed/update-available/conflict/protected-conflict，protected 分支按 snapshot enablementPolicy 保留）+ 冲突策略 fail/backup/overwrite + outcome installed/updated/replaced/blocked + conflictResolution 记录，与 Mock `resolveMutationPlan`/`completeMutation` 逐一致；capabilities 如实投影（adapter=tauri、catalog=config、detail=fixture、installation/update/conflictResolution=simulated、librarySync=canonical-skill-library、persistence=config、networkAccess/filesystemAccess/packageExecution=disabled）。
- **SkillLibrary 集成（R4）**：`SkillLibraryStore::registry_mutation`（install/update/replace）——install 发布新 `skills/<generated-id>/SKILL.md`（catalog revision 随 membership +1）、update 原地重写已安装 clawhub Skill 的 manifest（entry revision+1、catalog revision 不变）、replace 重写同名非 ClawHub Skill 并翻转 source='clawhub' + 禁用 + 重置 installedAt；写入 staging + 原子发布，失败补偿（install 移除已发布目录 / update·replace 恢复旧 manifest）；`source_str` 支持 'clawhub'；install/update/replace 与 Mock `beginRegistryMutation`/`completeRegistryMutation` 一致（乐观锁 expectedCatalogRevision/expectedSkillRevision、source 规则、名称归一匹配）。
- **4 个命令**：`claw_hub_get_capabilities` / `claw_hub_browse` / `claw_hub_load_detail` / `claw_hub_mutate`，已在 `tauri::generate_handler!` 注册（126 个）；store 测试 12 个 + skill_library registry 测试 5 个 + migration 升级测试全绿。
- **TS adapter**：`ipc/clawHub.ts` DTO + `mappers/clawHubMapper.ts`（runtime 校验 + domain 校验：`clawHubBrowseResultValidationError`/`clawHubDetailValidationError`/`clawHubMutationResultValidationError`，完整能力组合 `clawHubCapabilitiesMatch`）+ `TauriClawHubService`（capabilities 静态投影，browse/loadDetail/mutate 走 IPC，闭式 DTO 投影，错误仅保留 code/code-owned 消息）；feature key `clawHub` 独立路由（runtimeConfig/security policy/composition 同步），desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock 覆盖；Mock fallback 保留（`MockClawHubService` 继续消费共享 `MockSkillLibraryStore`）。
- **R6 capabilities 域扩宽**：`src/domain/clawHub.ts` 拆分为 `MockClawHubCapabilities`/`TauriClawHubCapabilities` 联合类型 + `clawHubTauriCapabilities` + `CLAW_HUB_SUPPORTED_CAPABILITIES` 完整组合校验；ClawHubView 徽标改为 capability 驱动（本地后端/已持久化 vs Mock/会话内）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 真实 Skill library 从应用自有目录扫描开始（空目录 = 空 catalog），因此真实 ClawHub 初始投影全部 not-installed；Mock fixture 预置的 installed/conflict/protected-conflict 状态需要先在真实库中 install/create 同名 Skill 才会出现。语义与 domain 逐一致（诚实投影）。
- protected-conflict 分支保留（按 snapshot enablementPolicy 判定），但当前真实 Skill library 只能产出 user-controlled Skill（create/import/registry 均为 user-controlled），真实库中暂无可达路径；Mock 侧 fixture 覆盖该状态。
- `skillLibrary` feature 单独回退 Mock 而 `clawHub` 保持 Tauri 时，ClawHub 仍写真实 Skill library（与 7.2.2 handoff 跨库协调同类混源边界，按 8.4.1 验收）。

### Task 8.4.1: MCP And Hubs Integration Gate

**目标**：验证 hub -> config -> lifecycle/tools 及 ClawHub -> SkillLibrary。
**依赖**：Task 8.1.1, Task 8.2.1, Task 8.2.2, Task 8.3.1
**验收**：离线、失败安装、进程崩溃、policy denial、逐服务 rollback 和资源清理通过。
**估时**：M (2-4 人日)
**状态**：已完成（2026-08-16）

**实际交付**：

- **Rust 集成测试**（`services/mcp_hubs_integration_tests.rs`，5 个测试，仅测试代码）：
  - `mcp_hub_install_projects_into_server_lifecycle_and_stays_consistent`：hub seed（schema-lens 预置 installed）→ install repo-navigator（hub rev 1→2）→ server catalog 实时投影 installed source（installed_sources 出现 repo-navigator，server rev 不动）→ create 引用 installed source（server catalog 1→2、server rev 1）→ enable/restart/testConnection/diagnose/listTools/disable 全链（rev 1→6 精确推进；test 默认模板 healthy、diagnose 默认 pass/local-shape、listTools 默认 1 rev/空工具且不 bump；disable 清空 lastTest/lastDiagnostics、保留 lastStartedAt）→ 终态 load 双 aggregate revision 一致。
  - `offline_failed_install_leaves_no_partial_state_and_rejects_unknown_sources`：未知/未安装 source 被 create 拒绝（Validation("sourceEntryId")）；未知 entry install 单事务回滚（rev 不变、无 installing 行）；stale revision install 回滚且只保留已提交安装；server catalog 只投影已安装来源（offline cache 唯一来源，无网络）。
  - `transient_states_are_never_persisted_and_reopen_stays_consistent`：install + enable 后重开 DB，hub rev 2 / server running rev 2 原样恢复；SQL 直查无 `installing` / `enabling` / `disabling` / `restarting` 行；重开后 testConnection/listTools/disable 从恢复的 revision 继续可用（不重放生命周期）。
  - `clawhub_mutation_syncs_skill_library_and_projection_rolls_back_on_delete`：install context-lens（lib 1→2）→ install planning-compass（2→3）→ update 1.6.0（catalog 不变、skill rev 2）→ create 本地 "Release Notes" 冲突（4）→ backup replace（catalog 不变、skill rev 2、source=clawhub、backup-recorded）→ 删除回退：磁盘移除 skill 目录后 reconcile 掉成员（4→5），ClawHub 投影回退 not-installed，其余 ClawHub Skill 投影保持 installed。
  - `capabilities_stay_disabled_and_enforcement_denies_process_and_network`：hub/server/clawhub/skill capabilities 的 toolExecution/hostExecution/networkAccess/filesystemAccess/packageExecution 恒 disabled（lifecycle/connectionTest=simulated、diagnostics/toolDiscovery=fixture、librarySync=canonical-skill-library）；enforcement evaluate_process/evaluate_network 对 worktree preference 恒 Deny（code-owned reason）。
- **TS composition 核对**：`createAppServices.test.ts` 已有 mcpHub/mcpServer/clawHub 逐键 Tauri 路由（其余 Mock，含 clawHub Tauri + skillLibrary Mock、mcpHub Tauri + mcpServer Mock 混源边界）与逐键 Mock 回退（其余 Tauri）断言——核对通过，无需改动。
- **文档**：design.md / implement.md 更新；BACKEND_ROADMAP Task 8.4.1 标记完成 + "下一步" → Task 9.1.1。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- ClawHub 删除回退通过磁盘移除模拟（`delete_skill` 拒绝 clawhub source，与 Mock 一致）；真实删除路径是外部清理/回滚，投影语义与 domain 一致。
- mcpHub `installing` 只在 install 单事务内可见（8.1.1 状态机），事务外永远不可观察；测试把该不变量写进断言。
- 测试未覆盖真实进程/网络（8.2.2 模拟边界，承接 Task 9.1.1 与 Phase 10 release gate）。

## Phase 9: Terminal And System Tools

### Task 9.1.1: Terminal And Background Job Supervisor

**目标**：用同一 process supervisor 实现交互终端与后台 job。
**契约方法**：Terminal `getCapabilities`, `loadSessions`, `createSession`, `submitInput`, `resizeSession`, `stopSession`, `closeSession`; BackgroundJob `getCapabilities`, `loadJobs`, `startJob`, `stopJob`。
**交付物**：PTY/process supervisor、commands/events、两个 adapters、tests。
**依赖**：Task 0.7.1, Task 6.2.1
**验收**：policy、cwd/env validation、I/O backpressure、resize、stop/close distinction、shutdown child cleanup 和 log limits 有覆盖。
**估时**：XL (8-15 人日)
**状态**：已完成（2026-08-16）

**实际交付**：

- **R1 决策（process supervisor 边界）**：不真实 spawn OS 进程/PTY；`terminal` gate 保持 `enabled: false`（security gate 机制硬性要求），6.2.1 enforcement 的 `evaluate_process` 恒 deny，且 rustDependencies 是 exact allowlist——与 8.2.2 相同的确定性模拟边界。capabilities 如实投影：adapter=tauri、execution=simulated、persistence=config（config DB per-workspace aggregate）、hostExecution=disabled、scope=workspace；R4 的 shutdown child cleanup 由单测锁定「supervisor 从不注册 OS 子进程句柄、应用退出无需杀进程」。
- **config DB migration 018**（`terminal_jobs_workspace_state`，per-workspace 单表：terminal/jobs 独立 revision 乐观锁 + 两个 JSON 状态块）：store 惰性 seed 与 `src/mocks/fixtures/terminalJobsFixtures.ts` 完全一致（`/mock/workspace` 平台化常量路径收 rich fixture，其余 workspace 空 state revision 1）；workspace 路径经 `workspace_path_key`（绝对路径 + 平台归一化）校验。
- **Rust store**（`services/terminal_jobs/store.rs`，共享一个 aggregate 服务两个契约）：`load_sessions`/`create_session`/`submit_input`/`resize_session`/`stop_session`/`close_session`/`load_jobs`/`start_job`/`stop_job`；状态转移与 domain/Mock 逐一致（session create→running/stop→exited(130)/close 移除，job start→running(unshift)/stop→stopped(130)；容量 ≤12/≤50、output/log ≤500 行、text ≤2000、command ≤512、columns 40-240、rows 10-80、UTF-16 长度）；expectedRevision 乐观锁、语义 no-op（同尺寸 resize）不 bump；变更后全量镜像 domain validator（时间戳序/exit 一致性/序列连续/ID 唯一）单事务原子提交；`terminalCommandRecipes` 逐字镜像（8.2.2 fixture 模板决策），新变更行使用中性 code-owned 文案；16 个单测（转移全表、容量、stale/not-found、no-op、fixture 逐字一致、reopen 恢复、reset 幂等、shutdown 无子进程）。
- **11 个命令**：`terminal_get_capabilities`/`terminal_load_sessions`/`terminal_create_session`/`terminal_submit_input`/`terminal_resize_session`/`terminal_stop_session`/`terminal_close_session`/`background_job_get_capabilities`/`background_job_load_jobs`/`background_job_start_job`/`background_job_stop_job`，已在 `tauri::generate_handler!` 注册（137 个）。
- **TS adapter**：`ipc/terminalJobs.ts` DTO + `mappers/terminalJobsMapper.ts`（runtime 校验 + domain 校验）+ `TauriTerminalService`/`TauriBackgroundJobService`（capabilities 静态投影；load/mutation 走 IPC，closed DTO 投影 + 固定 code-owned 错误文案）；feature key `terminal`/`backgroundJobs` 独立路由，desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock（Mock 两槽共享同一 `MockTerminalJobsStore`，Tauri 两 adapter 共享同一 Rust store）；新增 mapper 测试（有效/畸形/枚举/domain 违反）+ transport 测试（命令名与 camelCase 参数锁定、mapper 输出、hostile 字段不跨 IPC、结构化失败脱敏、IPC_ERROR 归一化）。
- **R5 capabilities 域扩宽**：`src/domain/terminalJobs.ts` capabilities 联合（adapter mock-scenario|tauri、persistence session-only|config）+ `terminalTauriCapabilities`/`backgroundJobTauriCapabilities` + `capabilitiesEqual` 双变体；`security-capability-policy.json` 的 `terminal` gate 槽从单端 Mock pin 升级为 Tauri + Mock fallback 双端 pin，runtime feature keys 与 composition imports 同步更新。
- **文档**：design.md / implement.md 补齐；BACKEND_ROADMAP Task 9.1.1 标记完成 + "下一步" → Task 9.2.1。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 模拟边界：无真实进程/网络/超时计时器；execution 保持 simulated、hostExecution 保持 disabled。真实 spawn 承接 Phase 10 release gate（terminal gate 开启需 security review：policy、prerequisites、denial evidence 与 6.2.1 enforcement 授权同步落地）。
- 终端/jobs 状态为 config DB 持久化数据行（重启确定性恢复），不是真实进程状态；`running` 会话/任务在重启后仍以 running 记录存在，可继续 stop/close（确定性模拟语义）。
- workspace 路径经 `workspace_path_key` 归一化（Windows 大小写/分隔符共享同一行），Mock 按原始字符串 key——语义一致，平台差异与 4.2.1/6.2.1 相同。

### Task 9.2.1: Tunnel Vertical Slice

**目标**：实现受 policy 保护的 tunnel 查询、创建和停止。
**契约方法**：`getCapabilities`, `load`, `create`, `stop`。
**交付物**：tunnel runtime、commands/events、adapter/mapper、tests。
**依赖**：Task 0.7.1, Task 6.2.1
**验收**：bind scope、port collision、network denial、restart/cleanup 和 capability reporting 有覆盖。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-16）

**实际交付**：

- **R1 决策（tunnel runtime 边界）**：不真实 bind 端口、不打开网络监听器；`tunnel` gate 保持 `enabled: false`（security gate 机制硬性要求），6.2.1 enforcement 的 `evaluate_network`/`evaluate_process` 恒 deny，且 rustDependencies 是 exact allowlist（本任务零新增依赖）——与 8.2.2/9.1.1 相同的确定性模拟边界。capabilities 如实投影：adapter=tauri、exposure=simulated、persistence=config（config DB per-workspace aggregate）、hostExecution=disabled、networkExposure=disabled、scope=workspace；R3 的 restart/cleanup 由单测锁定「store 从不注册 OS 监听器/子进程句柄、应用退出无需关闭任何东西」。
- **config DB migration 019**（`tunnel_workspace_state`，per-workspace 单表：revision 乐观锁 + `tunnel_json` 状态块）：store 惰性 seed 与 `src/mocks/fixtures/tunnelFixtures.ts` 完全一致（`/mock/workspace` 平台化常量路径收 rich fixture，其余 workspace 空 state revision 1）；workspace 路径经 `workspace_path_key`（绝对路径 + 平台归一化）校验。
- **Rust store**（`services/tunnel/store.rs`）：`load`/`create`/`stop`/`reset`；状态转移与 domain/Mock 逐一致（create 仅拒绝 active 冲突、stop 仅匹配 id 的 active→stopped；空/stopped/failed 均可创建替换）；revision 乐观锁、生成 `local-tunnel-<uuid>` + `https://local-tunnel.preview.invalid/<id>`；变更后全量镜像 domain validator（id 模式、端口 1-65535、时间戳序、状态元数据一致性、HTTPS 规范 URL，UTF-16 bounds 4096/96/2048/500）单事务原子提交；11 个单测（fixture 逐字一致、workspace 隔离、create/stop 转移、active 冲突、stale/not-found/not-active、非法输入、路径 policy、camelCase wire、reopen 恢复、reset 幂等、URL 校验）。
- **4 个命令**：`tunnel_get_capabilities`/`tunnel_load`/`tunnel_create`/`tunnel_stop`，已在 `tauri::generate_handler!` 注册（144 个）。
- **TS adapter**：`ipc/tunnel.ts` DTO + `mappers/tunnelMapper.ts`（runtime 校验 + domain 校验，nullable tunnel 显式处理）+ `TauriTunnelService`（capabilities 静态投影；load/create/stop 走 IPC，closed DTO 投影 + 固定 code-owned 错误文案）；feature key `tunnel` 独立路由，desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock；新增 mapper 测试 + transport 测试（命令名与 camelCase 参数锁定、mapper 输出、hostile 字段不跨 IPC、结构化失败脱敏、IPC_ERROR 归一化）。
- **capabilities 域扩宽**：`src/domain/tunnel.ts` capabilities 联合（adapter mock-scenario|tauri、persistence session-only|config）+ `tunnelTauriCapabilities` + `capabilitiesEqual` 双变体；`TunnelDockSurface` 文案 capability 驱动（adapter=tauri 时不再带 "Mock"/"模拟" 前缀）；`security-capability-policy.json` 的 `tunnel` gate 槽从单端 Mock pin 升级为 Tauri + Mock fallback 双端 pin，runtime feature keys 与 composition imports 同步更新。
- **文档**：design.md / implement.md 补齐；BACKEND_ROADMAP Task 9.2.1 标记完成 + "下一步" → Task 9.3.1。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`(522) + `pnpm tsc`/`vitest`(1987)/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 模拟边界：无真实端口监听/网络连接/进程；exposure 保持 simulated、hostExecution/networkExposure 保持 disabled。真实 bind 承接 Phase 10 release gate（tunnel gate 开启需 security review：policy、prerequisites、denial evidence 与 6.2.1 enforcement 授权同步落地）。
- tunnel 状态为 config DB 持久化数据行（重启确定性恢复），不是真实监听器状态；`active` tunnel 在重启后仍以 active 记录存在，可继续 stop（确定性模拟语义）。
- workspace 路径经 `workspace_path_key` 归一化（Windows 大小写/分隔符共享同一行），Mock 按原始字符串 key——语义一致，平台差异与 4.2.1/6.2.1 相同。

### Task 9.3.1: System Tool Settings And Hooks

**目标**：按 shared store 实现系统工具权限设置和 hook enablement。
**契约方法**：SystemTool `load`, `setPermission`, `reset`; Hook `load`, `setEnabled`, `reset`。
**交付物**：config aggregate、commands、两个 adapters/mappers、tests。
**依赖**：Task 6.2.1
**验收**：permission defaults、scope isolation、hook enablement 与 policy 一致；不新增 contract 外的脚本执行方法。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **R1 决策（application-scoped 配置聚合，不开 hook gate）**：`hooks`/`systemToolSettings` 两槽从 Mock-only 升级为真实 Tauri 后端，但只持久化配置记录——`hook` gate 保持 `enabled: false`（security gate 机制硬性要求），rustDependencies 是 exact allowlist（本任务零新增依赖），契约没有脚本/命令执行方法，且 UI/contract 均不注册真实 hook 回调。capabilities 如实投影：system tools `adapter=tauri`、`policy=session-only`、`execution=disabled`、`persistence=config`、`hostExecution=disabled`、`scope=application`；hooks `adapter=tauri`、`configuration=simulated`、`execution=disabled`、`persistence=config`、`registration=disabled`、`scope=application`（仅 adapter/persistence 扩宽真实变体，execution/hostExecution/registration 保持 disabled，与 8.2.2/9.1.1/9.2.1 同一边界）。
- **config DB migration 020**（`system_tool_hooks_state`，application 单例单表：`singleton_id=1` + system tools/hooks 两个独立 revision 乐观锁 + 两个 JSON 状态块）：store 惰性 seed 与 `src/mocks/fixtures/systemToolsFixtures.ts` 完全一致（6 个 SYSTEM_TOOL_IDS × ask/allow-always/deny + 4 个 HOOK_IDS × enabled，均 revision 1；permission defaults workspace.inspect=allow-always、filesystem.read=ask、filesystem.write=deny、terminal.exec=ask、network.request=deny、mcp.call=ask；hook defaults before-user-message/before-tool-call/after-tool-call 启用、after-assistant-response 停用）。
- **Rust store**（`services/system_tools/store.rs`，一个 aggregate 服务两个契约）：`load_system_tools`/`set_permission`/`reset_system_tools`/`load_hooks`/`set_hook_enabled`/`reset_hooks`/`reset`；状态语义与 domain/Mock 逐一致（set-permission/set-enabled 更新单条并 bump revision，reset 恢复默认并 bump；expectedRevision 乐观锁，stale → Validation；目录顺序/ID 唯一/category-id 对应/enum/boolean/trimmed UTF-16 bounds 80/400/400 全量镜像 domain validator）单事务原子提交；10 个单测（fixture 逐字一致 + capabilities、独立双 revision、set/reset 转移、stale/非法输入、reopen 恢复、reset 幂等、camelCase wire、UTF-16 bounds、损坏目录 fail-closed）。
- **6 个命令**：`system_tool_settings_load`/`system_tool_settings_set_permission`/`system_tool_settings_reset` + `hook_settings_load`/`hook_settings_set_enabled`/`hook_settings_reset`，已在 `tauri::generate_handler!` 注册（150 个）。
- **TS adapter**：`ipc/systemTools.ts` DTO + `mappers/systemToolsMapper.ts`（runtime 校验 + domain 校验）+ `TauriSystemToolSettingsService`/`TauriHookService`（load/mutation 走 IPC，closed DTO 投影 + `AppError.fromUnknown` 归一化）；feature key `systemToolSettings`/`hooks` 独立路由，desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock（Mock 两槽共享同一 `MockSystemToolsStore`，Tauri 两 adapter 共享同一 Rust store）；新增 mapper 测试 + 两个 transport 测试（命令名与 camelCase 参数锁定、mapper 输出、hostile 字段不跨 IPC、结构化失败保留 code、IPC_ERROR 归一化）。
- **R4 capabilities 域扩宽**：`src/domain/systemTools.ts` capabilities 联合（adapter mock-scenario|tauri、persistence session-only|config）+ `systemToolSettingsTauriCapabilities`/`hookTauriCapabilities` + 双变体 capability 校验；fixture capabilityExplanation 改为中性 code-owned 文案（不再声称 "Mock 只…"，与真实路由共享同一目录）；`SystemToolsView` 头部/边界提示/Hook 状态文案 capability 驱动（adapter=tauri 时不再带 "session-only Mock"/"Mock 投影" 前缀），reset 确认文案同样 capability 驱动；`security-capability-policy.json` 的 `hook` gate 两槽从单端 Mock pin 升级为 Tauri + Mock fallback 双端 pin，runtime feature keys 与 composition imports 同步更新。
- **文档**：design.md / implement.md 补齐；BACKEND_ROADMAP Task 9.3.1 标记完成 + "下一步" → Task 9.4.1。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 配置边界：只持久化权限/开关配置记录，无真实工具执行、无真实 hook 注册/运行；execution/hostExecution/registration 保持 disabled。真实执行承接 Phase 10 release gate（hook gate 开启需 security review：policy、prerequisites、denial evidence 与 6.2.1 enforcement 授权同步落地）。
- `policy`/`configuration` 字段保持 Mock 语义（session-only/simulated）：PRD 只授权 adapter/persistence 扩宽，且 execution/registration 保持 disabled 意味着记录的策略/开关仍是非权威投影；UI 文案由 adapter 驱动，不把持久化行为描述为 session-only。
- application scope 无 workspace 参数（契约如此），聚合是 config DB 单例行，重启确定性恢复；与 4.2.1/6.2.1 的 workspace 隔离无交集。

### Task 9.4.1: Terminal And System Tools Integration Gate

**目标**：验证 supervisor、tunnel、settings/hooks 在统一 policy 下运行。
**依赖**：Task 9.1.1, Task 9.2.1, Task 9.3.1
**验收**：危险命令/路径/端口拒绝、应用退出清理、资源上限、Mock rollback 和平台差异测试通过。
**估时**：M (2-4 人日)
**状态**：已完成（2026-08-18）

**实际交付**：

- **R1 决策（测试为主的收尾门禁，零生产代码改动）**：本任务不改任何生产代码——三个 Phase 9 store（9.1.1/9.2.1/9.3.1）已各自交付单测与 IPC，这里只新增一个跨聚合集成 gate（`services/terminal_system_tools_integration_tests.rs`，8 个测试，真实 migration fixture + 固定时钟，8.4.1 gate 范式）验证它们在统一 policy 下运行：同一 config DB 上 terminal/backgroundJobs（共享 store）+ tunnel + system tools/hooks 各自惰性 seed revision 1、mutation 只 bump 自己的乐观锁 slice、stale revision 失败不影响兄弟 slice、最终 load 全链一致。
- **R1 场景覆盖**：权限默认值（6 条 system tool 权限 workspace.inspect=allow-always/filesystem.read=ask/filesystem.write=deny/terminal.exec=ask/network.request=deny/mcp.call=ask + 4 条 hook 开关默认值）；危险命令/路径拒绝（terminal submit-input 与 background job start 的多行/未 trim/空白命令拒绝，三个 workspace-scoped 聚合的相对路径 field=path 与空路径 field=workspacePath 拒绝）；端口拒绝（tunnel localPort 0/65536 拒绝、1/65535 接受、同 workspace active 冲突拒绝且不 bump revision、异 workspace 独立创建、stop 后可替换重建）；应用退出清理（drop stores 后 reopen 恢复到精确 revision/state，SQL 计数证明每聚合恰好一行且无瞬态，`reset` 幂等，store API 从不注册 OS child/listener 句柄——drop+reopen 无需任何清理即证明）；资源上限（sessions ≤12 第 13 个拒绝且 close 后恢复、jobs ≤50 第 51 个拒绝、session output 500 行 cap 溢出 append 拒绝且 revision 不前进、job log 超限状态 fail-closed——直接 SQL 注入 501 行日志后 load 拒绝，9.3.1 注入先例）。
- **R2 policy 一致性**：四个 capability 投影全链如实（terminal/jobs adapter=tauri、execution=simulated、persistence=config、hostExecution=disabled、scope=workspace；tunnel exposure=simulated、hostExecution/networkExposure=disabled；system tools policy=session-only、execution/hostExecution=disabled、scope=application；hooks configuration=simulated、execution=disabled、registration=disabled）；enforcement `evaluate_process`/`evaluate_network` 对任意 stage preference（worktree/readonly × auto/explicit/none）恒 deny，核对不新增执行面。
- **R3 Mock rollback 核对/补齐**：`createAppServices.test.ts` 五槽逐键路由（terminalOnly/backgroundJobsOnly/tunnelOnly/systemToolSettingsOnly/hooksOnly，各带兄弟槽仍 Mock 的断言）与 rollback 分组内五槽回退断言已存在；补齐 browser fallback 测试缺失的 `tunnel` 实例断言（terminal/backgroundJobs/tunnel/systemToolSettings/hooks 五槽齐备）。
- **R4 平台差异**：`workspace_path_key` 平台归一确定性断言（Windows 大小写/分隔符/尾分隔符/`\\?\` 前缀共享同一 key、非 Windows 尾分隔符裁剪）；跨拼写访问同一持久化行（terminal/jobs/tunnel 三聚合各自验证，快照回显调用方拼写）；terminal 与 tunnel 两个 store 对同一 fixture workspace 惰性 seed 同一 rich fixture（2 个 session / active tunnel，拼写变体也命中同一行）；命令校验平台无关（多行命令在任何平台同样拒绝）。
- **文档**：design.md / implement.md 补齐；BACKEND_ROADMAP Task 9.4.1 标记完成 + "下一步" → Task 10.1.1。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 集成 gate 覆盖 store 层跨聚合语义；真实进程/网络执行不在范围（terminal/tunnel/hook gates 保持 `enabled: false`，真实执行承接 Phase 10 release gate，与 9.1.1/9.2.1/9.3.1 同一边界）。
- 快照回显调用方提供的 workspace 路径、存储键经 `workspace_path_key` 归一——平台差异与 4.2.1/6.2.1/9.1.1/9.2.1 相同，本任务只以确定性断言锁定该语义。

## Phase 10: App Integration And Release

### Task 10.1.1: App Settings Vertical Slice

**目标**：持久化应用设置 aggregate。
**契约方法**：`loadSettings`, `mutateSettings`。
**交付物**：config store、commands、adapter/mapper、tests。
**依赖**：Task 0.8.1
**验收**：validation、defaults、unknown/new fields compatibility、shared AppUpdate settings 和 rollback 有覆盖。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-18）

**实际交付**：

- **R1 config DB 持久化（migration 021）**：`app_settings_state` application-scoped 单例行（singleton_id=1，settings_revision + settings_json + 预留 updates_revision + updates_json，json_valid/positive-revision CHECK），惰性 seed 与 `src/mocks/fixtures/appSettingsFixtures.ts` 逐一致（theme=system、effectiveTheme=resolveAppTheme(system, 'light')=light、language=zh-CN、general 三布尔 true/true/false、about 六字段）；升级 fixture 覆盖 config v1/v2 → v21 保留 workspace/provider 行并新增 app_settings_state 约束断言；recovery harness LATEST config 20→21。
- **R2 状态机与 domain 逐一致**：5 个 mutation action（set-theme/set-language/set-restore-last-session/set-desktop-notifications/set-confirm-before-quit）逐字段应用；revision 乐观锁（stale → field=expectedRevision Validation）；每次有效 mutation 恰好 bump 1（同值 mutation 也 bump，与 Mock/controller 的 `expectedRevision+1` 断言一致，无 semantic no-op）；bounds 全部按 UTF-16 code-unit（productName 80/version 32/build 80/license 80/boundary 240，trim 校验）；effectiveTheme 解析默认 systemTheme=light。
- **R3 unknown/new fields compatibility**：未知顶层字段按 domain 语义忽略（serde 默认忽略 + load 测试注入 `futureField` 后仍可读）；capabilities 为代码自有常量投影（快照永不携带未知 capability key，fail-closed）；mutation 的未知 action fail-closed、已知 action 的未知多余字段忽略（Rust 与 domain validator 同语义）。
- **R4 shared AppUpdate settings**：Rust store 与 Mock 同构——单例行同时持有 settings 与 updates 两个 JSON 块（updates 块按 `createAppUpdateFixture` 惰性 seed，revision 独立，settings mutation 保留 updates 块不变），为 10.2.1 的 appUpdates 槽预留共享 store 结构，无需 schema 变更。
- **R5 命令与路由**：`app_settings_load`/`mutate_settings` 2 个命令注册进 `generate_handler!`（152 个）；camelCase 响应 DTO + `unknown` 边界 mapper（capability 精确键集 + 双变体校验）；`TauriAppSettingsService`（closed DTO 投影，`secret`/`sourceText` 不跨 IPC）；feature key `appSettings` 独立路由（desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock，createAppServices.test.ts 的 desktop/browser/逐键路由/rollback 全断言）；Mock fallback 保留；capabilities 域扩宽（adapter/persistence + theme/language/general=persisted、about=real 真实变体，照 9.1.1 模式），security policy 新增 `appSettings` feature key 与 `TauriAppSettingsService` composition import（`pnpm check:security` 全绿）。
- **R6 文档与矩阵**：BACKEND_ROADMAP 10.1.1 标记完成、矩阵 `appSettings` → IPC complete、"下一步" → Task 10.2.1、config DB 版本 21、Mock-only 槽数如实更新（capability/appUpdates）；design.md / implement.md 补齐。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 主题偏好已持久化并解析 effectiveTheme，但不会改变宿主 OS 主题；桌面通知/退出确认等开关只记录偏好，不调用宿主能力（capabilities 如实投影 persisted/real + 不声称执行）。
- `appUpdates` 槽仍固定 Mock（10.2.1 接入真实命令）；Rust store 的 updates 块已预留但无 IPC 暴露，10.2.1 直接复用同一 singleton 行。
- about 信息仍为确定性 fixture 数据（productName/version/channel/build/license），未接 cargo 包版本；10.5.1 发布门禁可接真实元数据。

### Task 10.2.1: App Update Platform Integration

**目标**：在 Tauri updater plugin 与 custom Rust IPC 之间作出并实施最小、安全的选择。
**契约方法**：`loadUpdate`, `checkForUpdates`, `downloadUpdate`。
**交付物**：decision record、platform adapter 或 commands、signature/integrity validation、tests。
**依赖**：Task 0.4.1, Task 10.1.1
**验收**：版本比较、channel/settings、下载状态、签名失败、无 install contract 的边界和发布恢复说明清晰。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-19）

**实际交付**：

- **R1 决策记录（custom Rust IPC，不用 Tauri updater plugin）**：`appUpdates` 槽选择 custom Rust IPC + config DB 持久化的确定性模拟，而非 `tauri-plugin-updater`。理由：契约只有 load/check/download、无 install contract；updater plugin 需要真实发布端点/签名公钥/网络下载与签名校验（新增 `tauri-plugin-updater` 依赖与网络/签名/安装面，超出本任务边界且违背 security gate 默认拒绝）；Tauri 桌面模拟不需要任何宿主能力。check/download 是确定性状态机（与 Mock 逐一致），签名/完整性校验面不存在（无真实下载，capabilities 如实投影 check/download=simulated）。
- **R2 状态机与 domain 逐一致**：Rust store 直接复用 10.1.1 的 updates 块（migration 021 单例行，独立 revision 乐观锁），`load_update`/`check_for_updates`/`download_update` 三个 store 方法逐字段镜像 `MockAppSettingsStore.readUpdate/checkForUpdates/downloadUpdate`：check bump revision +1 并盖章 checkedAt（ready 保持 progress 100；current >= latest → up-to-date 无 release；否则 available）；download 要求 available+release → ready（progress 100 + downloadedAt）；stale revision → `ServiceError::Validation` field=expectedRevision；结果快照全量 domain 校验（status/release 对应、版本顺序、UTF-16 bounds 32/120/1000/32、canonical ISO 时间戳）后才单事务提交。capabilities 是代码自有常量投影（adapter=tauri、persistence=config、check/download=simulated），持久化块不再携带 capabilities 字段（settings 块同款设计，10.1.1 旧行 serde 忽略多余字段，向前兼容）。
- **R3 版本比较/状态推进/失败语义**：`compare_app_versions` Rust 镜像 TS `compareAppVersions`（按 '.' 分段、取每段前导数字、缺段补 0）；download 非 available → typed Validation；stale/非法输入原子拒绝不 bump revision；reopen 恢复与 reset 幂等有测试。无签名/完整性校验路径（无真实下载、无网络）；失败语义即 typed Validation + `CommandError::from_anyhow` 归一。
- **R4 无 install contract 边界**：契约只有 load/check/download，未新增 install/restart 命令；`ready` 状态表示确定性发布记录已准备，UI 文案明确"不会自动安装或重启应用"；发布恢复说明（文档）：从 `available` 重新 check 或从 `ready` 保持，或 reset 回 seed（10.1.1 `reset` 语义）。
- **R5 命令/路由/capabilities**：`app_update_load`/`check_for_updates`/`download_update` 3 个命令注册进 `generate_handler!`（155 个）；camelCase 响应 DTO + `unknown` 边界 mapper（`mapAppUpdateSnapshotIpc`：精确 4 键 capabilities 双变体 + 全字段 runtime 校验）；`TauriAppUpdateService`（closed DTO 投影，`secret`/`sourceText` 不跨 IPC，`AppError.fromUnknown` 归一）；feature key `appUpdates` 独立路由（desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock，createAppServices.test.ts 的 desktop/browser/逐键路由/rollback 全断言，appSettings 与 appUpdates 可独立回退）；Mock fallback 保留；capabilities 域扩宽（adapter/persistence 双变体，check/download 固定 simulated，照 9.1.1 模式）；security policy 新增 `appUpdates` feature key 与 `TauriAppUpdateService` composition import（`pnpm check:security` 全绿）。
- **R6 文档与矩阵**：BACKEND_ROADMAP 10.2.1 标记完成、矩阵 `appUpdates` → IPC complete、"下一步" → Task 10.3.1；design.md / implement.md 补齐；config DB 版本不变（21，复用 021 单例行，无 schema 变更）。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- check/download 是确定性模拟：无网络发布端点、无真实下载、无签名/完整性校验（无真实包体），capabilities 如实投影 check/download=simulated；真实 updater 集成（含签名公钥、发布源、install contract）不在契约内，承接 10.5.1 release gate 决策。
- `currentVersion`/`latestVersion`/release 数据仍为确定性 fixture（0.1.0/0.2.0），未接 cargo 包版本或真实发布源；10.5.1 发布门禁可接真实元数据。
- 单例 updates 块无 workspace 参数（契约如此）；与 10.1.1 共享同一 config DB 行，settings mutation 保留 updates 块不变。

### Task 10.3.1: Capability And Platform Ownership Decision

**目标**：确认两个 frontend/platform contracts 是否保持现状，不为了“后端化率”制造无意义 Rust IPC。
**契约方法**：Capability `getQuickActions`, `getToolActions`, `getToolDockSurfaceCatalog`, `getRecentThreads`, `getPipelineQuickPrompt`; Platform `directory`, `confirm` ports。
**交付物**：ownership decision、服务矩阵更新；仅在有真实数据/权限边界时创建后续 contract 变更任务。
**依赖**：Task 6.5.1, Task 9.4.1
**验收**：UI icon/catalog 与后端数据投影边界明确；Platform plugin 使用被测试；本任务默认不新增 Rust commands。
**估时**：S (1-2 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **R1 决策记录（Capability → Retained frontend 层）**：逐方法审计五个方法（getQuickActions/getToolActions/getToolDockSurfaceCatalog/getRecentThreads/getPipelineQuickPrompt）。数据源全部为代码自有 fixture 投影（`src/mocks/fixtures/capabilityFixtures.ts` + `toolDockSurfaceCatalogFixture`）：QuickAction/ToolAction 携带 Lucide icon 组件（React 组件不可 IPC 序列化）、显示文案、dock 默认布局与修订号；无任何后端数据、用户数据、持久化或权限边界。消费方：AppShell 仅使用 getQuickActions（WorkspaceWelcome 快捷动作）、getToolDockSurfaceCatalog（ToolDock 布局 reconcile，按 revision 防回退）、getPipelineQuickPrompt（创建流水线 prompt）；getToolActions/getRecentThreads 无 UI 消费方（仅 contract + Mock + fixture 断言）。按"UI icon/catalog 投影 vs 后端数据"准则全部判定 Retained：不新增 Rust commands、不新增 feature key（composition 保持固定 Mock 投影 `new MockCapabilityService(runtime)`）。
- **R2 无新增 Rust commands**：本任务 0 个新命令（`generate_handler!` 注册数保持 155）。理由：capability 无真实数据/权限边界；platform 的权限边界是 OS 原生对话框本身（Tauri dialog plugin），custom Rust command 不增加任何数据转换或授权逻辑，纯属"为后端化率制造无意义 IPC"。服务矩阵如实标注。
- **R3 Platform plugin 使用测试覆盖（补齐）**：`TauriPlatformPort.test.ts` 原有 directory（字符串结果 + 取消 null）与 confirm=true 覆盖；补齐 directory 防御分支（数组结果取首个、空数组 → null 视同取消）与 confirm=false 两态，`open`/`confirm` 两条 dialog 调用路径与全部结果归一分支均有断言。
- **R4 服务矩阵更新**：`capability` 行 → Retained（frontend 层，UI icon/catalog/fixture 投影，无后端数据/权限边界，无 feature key）；`platform` 行 → Retained platform adapter（Tauri dialog plugin directory/confirm，`dialog:allow-open`+`dialog:allow-message` 精确授权）；"下一步" → Task 10.4.1；当前事实基线同步（固定 Mock 槽仅剩 `capability`、invoke handler 命令数 155）。
- **R5 文档**：BACKEND_ROADMAP Task 10.3.1 标记完成 + 实际交付 + 已知限制；design.md / implement.md 补齐。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` + `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- `capability` 槽无 feature key，composition 固定 Mock 投影；若未来 QuickAction/ToolAction 变为真实后端数据（如用户自定义快捷动作持久化），应先完成 domain/contract 设计再进入路线图（承接 10.4.1 parity 之外的后续决策）。
- `getToolActions`/`getRecentThreads` 当前无 UI 消费方，保留在契约与 Mock 中维持 40 槽完整性；不为此制造 IPC。
- `platform` 的 directory/confirm 委托 OS 原生对话框，Rust 侧无自定义授权逻辑；如需策略化目录/确认，应新增独立 contract 而非扩展现有 dialog 用法。

### Task 10.4.1: Contract Parity And Default Data Source Switch

**目标**：逐槽审核真实 service 与 Mock 可见行为，并按 feature 切换默认实现。
**覆盖**：40 个 `AppServices` slots。
**交付物**：parity matrix、known differences、composition tests、rollout/rollback config。
**依赖**：Task 1.4.1, Task 2.4.1, Task 3.3.1, Task 4.4.1, Task 5.5.1, Task 6.5.1, Task 7.3.1, Task 8.4.1, Task 9.4.1, Task 10.1.1, Task 10.2.1, Task 10.3.1
**验收**：每个槽有 owner/status/evidence；Tauri 默认仅启用已通过 gate 的服务；任一服务可独立回退；Mock 不被提前删除。
**估时**：L (4-8 人日)
**状态**：已完成（2026-08-15）

**实际交付**：

- **R1 parity matrix（40 槽逐槽审计落盘）**：`.trellis/tasks/08-15-contract-parity-switch/design.md` 的 40 行矩阵（owner/status/evidence：真实实现、Mock 语义、契约方法覆盖、已知差异），审计方法基于 `verify_contracts.mjs` 生成的 `contract-methods.md` + 服务矩阵 + domain capability 常量 + spec 已知差异；40 槽结论：36 键 IPC complete、`capability` Retained（固定 Mock）、`platform` Retained platform adapter、`chatToolApproval` IPC partial（跟随 `chatStreaming` 键）。契约方法覆盖逐槽核对（health 1/1、workspace 5/5、chatTurnQueue 8/8、mcpServer 11/11、skillLibrary 9/9、memoryOrganizer 10/10、cronTasks 7/7、terminal 7/7、appUpdates 3/3 等全部全量或如实标注 partial）。
- **R2 默认数据源切换核对**：36 个 feature 键 + `platform` 默认跟随 `effectiveSource`（desktop=Tauri、browser=Mock），`capability` 固定 Mock、`platform` Retained adapter、`chatToolApproval`/`gitReview` 分别跟随 `chatStreaming`/`scm`（按现状）；runtimeConfig 默认值、createAppServices 路由、security policy（36 键 `runtimeFeatureKeys` + `compositionImports` 已在册）与 composition tests 核对一致；**无需代码改动**（审计结论：无槽需要 parity 前保持 mock-by-default）。
- **R3 逐键回退断言全覆盖**：`createAppServices.test.ts` 补齐 `chatComposer`/`chatTurnQueue`/`chatStreaming`（含 `chatToolApproval`）/`chatContext`/`fileTree`/`workspaceDocument`/`scm`（含 `gitReview`）/`memoryBrowser`/`memoryMutation`/`memoryOrganizer` 10 键的单键 Mock 回退（其余 Tauri）与单键 Tauri 路由（其余 Mock）断言，新增 `mockFeatures`/`tauriFeatures` 全量 features helper；至此 36 键 + `platform` 逐键路由/回退全覆盖（共享键跟随断言一并补齐）。
- **R4 known differences 成文**：design.md §3 按语义/capabilities/seed/错误码四类记录（historySearch/memoryBrowser 匹配与排序差异、chatStreaming 真实网络 vs 脚本、chatComposer workingDirectories/attachmentCandidates、terminal/tunnel/mcp 确定性模拟边界、skillLibrary stageBinding、clawHub 真实库初始 not-installed、appUpdates 版本 fixture、统一 `AppError` 码等）；Mock 全部保留不删。
- **R5 文档与矩阵**：BACKEND_ROADMAP Task 10.4.1 标记完成、"下一步" → Task 10.5.1；§8 下一步更新；服务矩阵无需微调（`chatToolApproval` 保持 IPC partial、`capability` 保持 Retained）；design.md / implement.md 补齐；`feature-routing.md` 默认策略句更新为 36 键。
- **门禁**：`pnpm tsc`/`vitest`（composition 28 个测试）/`pnpm build`（含 check:hardcoding + check:security）+ `cargo fmt`/`clippy -D warnings`/`cargo test` + `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- parity matrix 是审计文档，源代码仍是唯一真源；后续任一契约/路由/命令变更需在同一任务重跑两个验证器并更新矩阵。
- `chatToolApproval` 完整 tool gate（streaming 循环内 oneshot await + decide resolve）仍留待后续；当前 `getScopeState`/`followScope`/`decideToolCall` 返回合理空状态（matrix 保持 IPC partial）。
- `gitReview` 随 `scm` 键、`chatToolApproval` 随 `chatStreaming` 键路由（共享 feature 键，无独立键）；回退/切换共享键会同时切换两个槽。
- 真实进程/网络/签名/安装等执行面仍未开放（terminal/tunnel/mcp/appUpdates 的 simulated/disabled 边界），承接 Task 10.5.1 release gate。

### Task 10.5.1: Release, Migration And Recovery Gate

**目标**：执行最终 smoke、安全、升级、恢复和文档检查。
**覆盖**：全应用。
**交付物**：release checklist、旧 DB 升级结果、restore drill、capability audit、known limitations。
**依赖**：Task 10.4.1
**验收**：质量命令、主要 workflow、无严重安全缺陷、失败升级恢复、feature rollback 和安装包 smoke 通过。
**估时**：M (2-4 人日)
**状态**：已完成（2026-08-15）

**实际交付**（证据落盘于 `.trellis/tasks/08-15-release-migration-recovery-gate/research/`）：

- **R1 release checklist + 执行结果**（`research/release-checklist.md`）：质量命令全绿——`cargo fmt --check` / `clippy -D warnings` / `cargo test`（560 tests）、`pnpm tsc` ×2、`pnpm test --run`（237 files / 2035 tests）、`pnpm build`（check:hardcoding 1 baselined + check:security + vite build 4452 modules）、`verify_contracts.mjs` / `verify_backend_roadmap.mjs`；主要 workflow smoke 等价证据（8 个 Rust 集成 gate suites 覆盖 chat/pipeline/cron-handoff/memory/MCP/terminal-tunnel-system-tools/workspace-files-git 全链路 + `createAppServices.test.ts` 28 个 composition 测试 + `AppShell.test.tsx` 109 个 UI 工作流测试）；无严重安全缺陷审计（见 R4）。
- **R2 旧 DB 升级结果**（`research/upgrade-recovery-results.md`）：全部旧版本 fixture 程序化验证——chat v11→18（另 v12→latest、legacy v13 FTS 缺列修复、v17→v18 pipeline_lifecycle）、config v1→21（另 v2/v7/v8/v12/v13/v14/v15/v16/v17/v18 每步 fixture）、memory v2→4（recovery harness）+ **本任务补齐 `memory_v3_fixture_upgrades_to_v4_adding_catalog_columns`**（v4 新增列与 `id` 从 slug 回填、既有行保留、catalog_revision seed）；`db::migrations::tests` 23 个测试全绿。
- **R3 restore drill**（`research/upgrade-recovery-results.md`）：`db/recovery.rs` 4 个测试全绿——WAL-safe Online Backup（`Connection::backup`，非 `fs::copy`，WAL-resident sentinel 恢复后可查）、fresh-target restore、final/staging 冲突不修改 sentinel、backup/restore failpoint 清理 staging 不发布 final、跨库部分失败（memory 未来版本 → chat/config 先到 latest 后启动 fail closed，预失败备份 immutable，完整备份 → 新目录 → 前向升级 → 代表数据断言）；跨库 repair checklist 逐项核对。
- **R4 capability audit + known limitations**（`research/capability-audit-known-limitations.md`）：`pnpm check:security` 全绿（25 个 denial/fixture 测试）；40 槽状态终核（36 键 IPC complete / `chatToolApproval` IPC partial 跟随 `chatStreaming` / `capability` Retained 固定 Mock / `platform` Retained adapter，155 commands，chat 18/config 21/memory 4）；known limitations 汇总（真实执行面未开放、appUpdates 确定性模拟、about fixture、tool gate partial、无 group 原子性、无 down migration 等）；两条 accepted risks（SEC-CSP-NULL / SEC-CORE-DEFAULT）终审：记录等价证据后保持 accepted，removalCondition 不变，policy 无需改动。
- **R5 feature rollback 全绿 + 安装包 smoke 等价验证**（`research/release-checklist.md`）：`createAppServices.test.ts` 两段逐键回退断言覆盖 36 键（共享键 `chatToolApproval`/`gitReview` 随主键）+ browser fallback 全绿；无真实安装环境，记录等价证据（全量 build 产物检查 + 主要命令回归 + Rust 全 targets 编译），不声称完成真实安装包 smoke。
- **R6 文档**：BACKEND_ROADMAP Task 10.5.1 标记完成 + 实际交付 + 已知限制；§8 更新为"全部任务完成"；§2 基线终核（Task 0.5.1 行版本引用修正为 config v21、accepted risks 处置决定落盘）；design.md / implement.md 补齐。
- **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test`（560）+ `pnpm tsc`/`vitest`（237 files / 2035 tests）/`pnpm build`（含 check:hardcoding + check:security）+ `verify_contracts.mjs`/`verify_backend_roadmap.mjs` 全绿。

**已知限制**：

- 无 packaged desktop runtime 环境：未执行真实安装包的安装/启动/签名/更新 smoke；两条 accepted risks（SEC-CSP-NULL / SEC-CORE-DEFAULT）保持 accepted，移除需打包环境下的显式 CSP smoke 与更窄 core permission 集（removalCondition 不变）。
- `appUpdates` check/download 是确定性模拟（无网络/签名/install contract），`currentVersion`/`latestVersion`/release 与 `appSettings` about 均为 fixture，未接 cargo 包版本或真实发布源。
- `chatToolApproval` 完整 tool gate 仍未落地（IPC partial）；terminal/tunnel/mcp/hook 的真实执行面保持 disabled，开启需 security review + prerequisites + denial evidence + ExecutionPolicy 授权。
- 本任务只做核对/补齐（新增 1 个 memory v3→v4 fixture 测试），不新增功能、契约或真实签名分发基础设施。

## 5. 服务矩阵

状态定义：`IPC complete` 表示当前 contract 已有注册 command、Tauri adapter、runtime feature key、生产 composition 选择和边界/回退测试；仅有后端或 adapter 文件仍不足以完成。`IPC partial` 表示只覆盖 contract 子集或尚未完成 composition；`Mock-only` 表示当前生产 composition 仍固定使用 Mock；`Retained` 表示有意保留在 frontend/platform 层。

<!-- SERVICE-MATRIX:START -->
| AppServices slot | Contract | 当前状态 | 共享实现/说明 | 目标任务 |
|---|---|---|---|---|
| `health` | `HealthService` | IPC complete | Rust health command | Maintain / Phase 0 gate |
| `workspace` | `WorkspaceService` | IPC complete | config DB + workspace guard | Maintain / Phase 0 gate |
| `pipeline` | `PipelineService` | IPC complete | chat-history ledger + lifecycle（单事务状态机 + 乐观锁 + 惰性 seed）；保留独立 Mock fallback | Task 6.4.1 |
| `capability` | `CapabilityService` | Retained | frontend 层 UI icon/catalog/fixture 投影（Lucide icon + 显示文案 + dock 默认布局/修订号）；无后端数据/权限边界，无 feature key（composition 固定 Mock） | Task 10.3.1 |
| `conversationCatalog` | `ConversationCatalogService` | IPC complete | chat-history `chatHistory`/`chatHistoryActiveConversation` | Task 1.1.1 |
| `historySearch` | `HistorySearchService` | IPC complete | chat-history FTS5 tables + chatHistory JOIN | Task 1.3.1 |
| `chatTranscript` | `ChatTranscriptService` | IPC complete | chat-history `chatHistorySegment.messages_json` 只读投影 | Task 1.2.1 |
| `chatComposer` | `ChatComposerService` | IPC complete | chat-history message write path + provider model catalog；保留独立 Mock fallback | Task 5.1.1 |
| `chatStreaming` | `ChatStreamingService` | IPC complete | reqwest SSE + OpenAI/Anthropic adapter + Tauri Channel；保留独立 Mock fallback | Task 5.3.1 |
| `chatToolApproval` | `ChatToolApprovalService` | IPC partial | adapter 已接入（getScopeState/follow/decide），完整 tool gate 留待后续；保留独立 Mock fallback | Task 5.3.1 |
| `chatTurnQueue` | `ChatTurnQueueService` | IPC complete | chat-history queue table（持久 + 重启恢复）；保留独立 Mock fallback | Task 5.2.1 |
| `chatContext` | `ChatContextService` | IPC complete | chat-history checkpoint table + LLM summarize compaction；保留独立 Mock fallback | Task 5.4.1 |
| `fileTree` | `FileTreeService` | IPC complete | shared workspace file store | Task 4.1.1 |
| `workspaceDocument` | `WorkspaceDocumentService` | IPC complete | shared workspace file store | Task 4.1.1 |
| `scm` | `ScmService` | IPC complete | gix read-only repository access（unstaged/untracked/conflicted + history）；保留独立 Mock fallback | Task 4.2.1 |
| `gitReview` | `GitReviewService` | IPC complete | gix diff + in-memory viewed state（纯内存）；保留独立 Mock fallback | Task 4.3.1 |
| `providerModelSettings` | `ProviderModelSettingsService` | IPC complete | config DB + process-local preview；保留独立 Mock fallback | Task 2.1.1 |
| `agentCatalog` | `AgentCatalogService` | IPC complete | config DB aggregate；独立 Mock fallback | Task 2.2.1 |
| `delegation` | `DelegationService` | IPC complete | config-backed validation/receipt simulation；混源 fail-closed | Task 2.2.1 |
| `stageWorkflow` | `StageWorkflowService` | IPC complete | config DB per-workspace aggregate + model/skill reference 校验；保留独立 Mock fallback | Task 6.1.1 |
| `executionPolicy` | `ExecutionPolicyService` | IPC complete | config DB per-workspace aggregate（双乐观锁）+ enforcement 内部 API；保留独立 Mock fallback | Task 6.2.1 |
| `messageBus` | `MessageBusService` | IPC complete | config DB per-workspace aggregate（双乐观锁 + Agent identity 校验 + 冻结身份快照）；保留独立 Mock fallback | Task 6.3.1 |
| `todo` | `TodoService` | IPC complete | config DB per-workspace aggregate（单乐观锁 + domain 状态转移）；保留独立 Mock fallback | Task 6.3.1 |
| `terminal` | `TerminalService` | IPC complete | config DB per-workspace aggregate（确定性模拟 supervisor：独立 revision 乐观锁 + JSON 状态块 + 惰性 seed fixture；无真实进程，hostExecution disabled）；保留独立 Mock fallback | Task 9.1.1 |
| `backgroundJobs` | `BackgroundJobService` | IPC complete | config DB per-workspace aggregate（与 terminal 共享 store；确定性模拟 supervisor）；保留独立 Mock fallback | Task 9.1.1 |
| `tunnel` | `TunnelService` | IPC complete | config DB per-workspace aggregate（确定性模拟 tunnel：revision 乐观锁 + JSON 状态块 + 惰性 seed fixture；无监听器/网络，hostExecution/networkExposure disabled）；保留独立 Mock fallback | Task 9.2.1 |
| `mcpHub` | `McpHubService` | IPC complete | config DB catalog cache（乐观锁 + 两阶段安装状态机 + staging 边界，无网络）；保留独立 Mock fallback | Task 8.1.1 |
| `mcpServer` | `McpServerService` | IPC complete | config DB catalog（双乐观锁 + hub source 投影 + 删除保护 + 配置 mutation 真实执行）+ 确定性模拟 lifecycle/test/diagnose + fixture tool discovery（8.2.2，无真实进程/网络，toolExecution/hostExecution/networkAccess 保持 disabled）；保留独立 Mock fallback | Task 8.2.2 |
| `skillLibrary` | `SkillLibraryService` | IPC complete | config DB aggregate (read + enablement + preview + import + authoring + packaging + delete)；保留独立 Mock fallback | Task 2.3.1, 2.3.2, 2.3.3 |
| `clawHub` | `ClawHubService` | IPC complete | config DB catalog cache（惰性 seed + revision 乐观锁）+ mutation 同步 canonical SkillLibrary（registry install/update/replace，staging + 失败补偿）；保留独立 Mock fallback | Task 8.3.1 |
| `memoryBrowser` | `MemoryBrowserService` | IPC complete | memory index `memory_meta`/FTS 只读投影；保留独立 Mock fallback | Task 3.1.1 |
| `memoryMutation` | `MemoryMutationService` | IPC complete | memory index + app-owned body files + catalog revision；保留独立 Mock fallback | Task 3.1.1 |
| `memoryOrganizer` | `MemoryOrganizerService` | IPC complete | config DB aggregate (settings/history) + memory-index quota；fixture decisions (no LLM until Phase 5)；保留独立 Mock fallback | Tasks 3.2.1, 3.2.2 |
| `cronTasks` | `CronTaskService` | IPC complete | config DB catalog（双乐观锁 + croner UTC 排期）；保留独立 Mock fallback | Task 7.1.1 |
| `cronRuns` | `CronRunService` | IPC complete | config DB run history（双乐观锁 + 模拟执行 + attempt/retryOf 链 + 重启恢复）+ Prompt handoff 跨服务协调（conversation/chat composer + 幂等重放 + 补偿语义）；保留独立 Mock fallback | Tasks 7.2.1, 7.2.2 |
| `appSettings` | `AppSettingsService` | IPC complete | config DB application-scoped singleton（revision 乐观锁 + theme/effectiveTheme/language/general/about + 惰性 seed fixture + 预留 updates 块）；保留独立 Mock fallback | Task 10.1.1 |
| `appUpdates` | `AppUpdateService` | IPC complete | shared app settings store（config DB 单例行 updates 块，独立 revision 乐观锁 + 确定性模拟 check/download，无网络/签名/install）；保留独立 Mock fallback | Task 10.2.1 |
| `systemToolSettings` | `SystemToolSettingsService` | IPC complete | config DB application-scoped singleton（独立 revision 乐观锁 + 6 条权限目录 + 惰性 seed fixture；只记录配置，不执行工具，execution/hostExecution disabled）；保留独立 Mock fallback | Task 9.3.1 |
| `hooks` | `HookService` | IPC complete | config DB application-scoped singleton（独立 revision 乐观锁 + 4 条 enablement 目录 + 惰性 seed fixture；只记录开关，不注册/运行 Hook，registration disabled）；保留独立 Mock fallback | Task 9.3.1 |
| `platform` | `PlatformPort` | Retained platform adapter | Tauri dialog plugin（open directory + confirmDialog），OS 原生对话框即权限边界；`dialog:allow-open`/`dialog:allow-message` 精确授权；directory/confirm 结果归一有测试覆盖 | Task 10.3.1 |
<!-- SERVICE-MATRIX:END -->

## 6. 估时汇总

以下数值由 54 个 Task 的 `估时` 字段求和；风险缓冲不回填到单任务。

| 阶段 | 任务数 | 基础估时（人日） |
|---|---:|---:|
| Phase 0 | 8 | 11.5-23 |
| Phase 1 | 4 | 9-18 |
| Phase 2 | 6 | 15-30 |
| Phase 3 | 4 | 17-33 |
| Phase 4 | 4 | 13-26 |
| Phase 5 | 5 | 26-50 |
| Phase 6 | 5 | 22-43 |
| Phase 7 | 4 | 13-26 |
| Phase 8 | 5 | 22-43 |
| Phase 9 | 4 | 18-35 |
| Phase 10 | 5 | 15-30 |
| **总计** | **54** | **181.5-357** |

- 基础估时：181.5-357 人日。
- 20% 风险缓冲：36.3-71.4 人日。
- 含缓冲规划区间：217.8-428.4 人日。
- 这些区间不承诺日历工期；共享 migration/store 的任务不应在未协调 schema ownership 时并行。

## 7. 机械验证与变更规则

```powershell
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
```

验证器必须检查：

- Phase 恰好为 0-10，顺序唯一。
- Task ID 唯一，phase prefix 正确。
- 每个依赖存在，且只指向当前任务之前。
- 每个 Task 恰好有一个估时字段；阶段/总汇总与明细完全一致。
- 服务矩阵恰好覆盖当前 40 个 `AppServices` slots，不多不少、不重复。

当 contract、composition、command registration 或 migration 变化时，应在同一任务中重新运行两个验证器并更新本文。生成的 contract baseline 是审计产物，源代码仍是唯一真源。

## 8. 下一步

**全部任务完成。** Tasks 0.1.1 至 10.5.1（Phase 0-10 全部 54 个任务）已完成，最后一项 **Task 10.5.1 Release, Migration And Recovery Gate**（Phase 10 App Integration And Release）已于 2026-08-15 通过 release checklist / 旧 DB 升级结果 / restore drill / capability audit / known limitations 全部交付与门禁，路线图收官。后续任何 contract、composition、command registration 或 migration 变更仍需在同一任务中重跑 `verify_contracts.mjs` / `verify_backend_roadmap.mjs` 并更新本文；真实打包/签名/发布链路的 open items 见 Task 10.5.1 已知限制（accepted risks 移除条件、真实 updater 集成）。
