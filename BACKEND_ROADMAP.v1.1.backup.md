# NonaCode 后端实现路线图 v1.1

> 将前端 Mock 服务迁移到 Tauri Rust 后端的完整实施计划

**文档版本**: v1.1
**最后更新**: 2026-07-26
**基线提交**: `b8f4143`
**审查分支**: `master`

---

## 文档目的

本路线图基于当前仓库事实，为 NonaCode 后端迁移提供准确且可执行的实施指南。它明确：
- 40 个应用服务槽的当前状态与目标归属
- 三个 SQLite 数据库的所有权边界和已有能力
- 按依赖关系组织的 10 个实施阶段
- 每个任务的契约范围、交付物、验收标准和估时
- 安全、迁移、IPC、测试和回滚的全局门禁

本文档不承诺超出现有契约的产品能力，不修改运行时代码，不删除 Mock 服务。

---

## 统计口径

- **契约文件**: 40 个（`src/contracts/*.ts`，包含 39 个 `*Service` 接口和 1 个 `PlatformPort`）
- **应用服务槽**: 40 个（`src/app/createAppServices.ts:99-140` 定义的 `AppServices` 属性）
- **生产 Mock 服务**: 35 个类文件（`src/services/Mock*.ts`，不含测试文件；多接口实现覆盖全部 40 个槽位）
- **已注册 Rust 命令**: 14 个（`src-tauri/src/lib.rs:47-62`）
- **SQLite 数据库**: 3 个（chat-history、config、memory-index）

---

## 当前后端成熟度

### 成熟度定义

- **IPC complete**: 契约的当前方法均有 Tauri adapter、已注册 Rust command/store 和边界测试
- **IPC partial**: 只有契约子集可用，部分 capability 或方法明确 unavailable/unsupported
- **Platform adapter**: 使用官方 Tauri plugin 或浏览器平台 API，不属于自定义 Rust command
- **Mock-only**: Tauri 默认组合仍实例化 Mock，未接真实后端
- **Frontend retained**: 职责属于 UI catalog/composition，不计划整体迁入 Rust
- **Split required**: 契约混合持久化、运行时、平台或 UI follow 职责，实施前需明确边界

### 当前状态汇总

- **IPC complete**: 2 个（Health, Workspace）
- **IPC partial**: 1 个（Pipeline - 仅 ledger 查询可用，lifecycle 和 execution 不可用）
- **Platform adapter**: 1 个（PlatformPort - 使用 `@tauri-apps/plugin-dialog`，无自定义命令）
- **Mock-only**: 36 个

### 详细说明

**Health** (IPC complete)
- 契约: `HealthService`
- 实现: `TauriHealthService` → `health_check` command
- 状态: 完整实现当前契约

**Workspace** (IPC complete)
- 契约: `WorkspaceService`
- 实现: `TauriWorkspaceService` → 5 个已注册命令
- 状态: 完整实现当前契约

**Pipeline** (IPC partial)
- 契约: `PipelineService`
- 实现: `TauriPipelineService` → 8 个 ledger 命令
- 状态: create/ledger 查询可用；`queryLifecycle` 和 `mutateLifecycle` 抛出 unsupported；execution 能力不可用

**PlatformPort** (Platform adapter)
- 契约: `PlatformPort`
- 实现: `TauriPlatformPort` → 使用 `@tauri-apps/plugin-dialog` 和 `window.confirm`
- 状态: 完整平台适配器，无自定义 Rust 命令

**其余 36 个服务** (Mock-only)
- 状态: `createAppServices.ts:169-264` 无条件实例化 Mock 实现

---

## 数据库所有权

NonaCode 使用三个独立的 SQLite 数据库，各自管理不同的 bounded context。

### chat-history.sqlite3
**Migration 版本**: 12
**所有权**: 会话、聊天记录、子代理、Pipeline ledger、工作区 CWD 键
**已有表**:
- `conversations`, `conversation_segments` (migrations 001-002)
- `conversation_sharing` (migration 003)
- `conversation_fts`, `segment_fts` (migrations 004-005)
- `subagent_identities`, `subagent_runs`, `subagent_run_segments`, `subagent_messages` (migrations 006-009)
- `pipeline_ledgers`, `pipeline_ledger_entries` (migrations 010-011)
- `workspace_cwd_keys` (migration 012)

### config.sqlite3
**Migration 版本**: 1
**所有权**: 工作区 catalog，以及未来的 app/provider/agent/workflow/policy/tool/hook/cron 配置
**已有表**:
- `workspace_projects` (migration 001)

### memory/memory-index.sqlite3
**Migration 版本**: 3
**所有权**: 记忆元数据和全文搜索索引（正文文件仍位于 memory 目录）
**已有表**:
- `memory_metadata` (migration 001)
- `memory_fts`, `memory_fts_trigram` (migrations 002-003)

### 跨库一致性原则

跨库操作**不具备**单事务原子性。设计必须通过以下方式保证一致性：
- 幂等命令设计
- 明确的写入所有者
- 补偿/恢复逻辑
- 旧版本数据升级测试

---

## 40 槽服务处置矩阵

按 `AppServices` 定义顺序列出所有服务的当前状态和目标归属。

| # | 服务槽 | 契约文件 | 当前生产实现 | 成熟度 | 目标归属 | 目标阶段 |
|---|--------|----------|--------------|--------|----------|----------|
| 1 | health | HealthService | TauriHealthService | IPC complete | Rust IPC | - |
| 2 | workspace | WorkspaceService | TauriWorkspaceService | IPC complete | Rust IPC | - |
| 3 | pipeline | PipelineService | TauriPipelineService | IPC partial | Rust IPC | Phase 6 |
| 4 | capability | CapabilityService | MockCapabilityService | Mock-only | Split required | Phase 10 |
| 5 | conversationCatalog | ConversationCatalogService | MockConversationCatalogService | Mock-only | Rust IPC | Phase 1 |
| 6 | historySearch | HistorySearchService | MockHistorySearchService | Mock-only | Rust IPC | Phase 1 |
| 7 | chatTranscript | ChatTranscriptService | MockChatTranscriptService | Mock-only | Rust IPC | Phase 1 |
| 8 | chatComposer | ChatComposerService | MockChatComposerService | Mock-only | Rust IPC | Phase 5 |
| 9 | chatStreaming | ChatStreamingService | MockChatStreamingService | Mock-only | Rust IPC | Phase 5 |
| 10 | chatToolApproval | ChatToolApprovalService | MockChatToolApprovalService | Mock-only | Rust IPC | Phase 5 |
| 11 | chatTurnQueue | ChatTurnQueueService | MockChatTurnQueueService | Mock-only | Rust IPC | Phase 5 |
| 12 | chatContext | ChatContextService | MockChatContextService | Mock-only | Rust IPC | Phase 5 |
| 13 | fileTree | FileTreeService | MockFileTreeService | Mock-only | Rust IPC | Phase 4 |
| 14 | workspaceDocument | WorkspaceDocumentService | MockWorkspaceDocumentService | Mock-only | Rust IPC | Phase 4 |
| 15 | scm | ScmService | MockScmService | Mock-only | Rust IPC | Phase 4 |
| 16 | gitReview | GitReviewService | MockGitReviewService | Mock-only | Rust IPC | Phase 4 |
| 17 | providerModelSettings | ProviderModelSettingsService | MockProviderModelSettingsService | Mock-only | Rust IPC | Phase 2 |
| 18 | agentCatalog | AgentCatalogService | MockAgentCatalogService | Mock-only | Rust IPC | Phase 2 |
| 19 | delegation | DelegationService | MockDelegationService | Mock-only | Rust IPC | Phase 2 |
| 20 | stageWorkflow | StageWorkflowService | MockStageWorkflowService | Mock-only | Rust IPC | Phase 6 |
| 21 | executionPolicy | ExecutionPolicyService | MockExecutionPolicyService | Mock-only | Rust IPC | Phase 6 |
| 22 | messageBus | MessageBusService | MockMessageBusService | Mock-only | Rust IPC | Phase 6 |
| 23 | todo | TodoService | MockTodoService | Mock-only | Rust IPC | Phase 6 |
| 24 | terminal | TerminalService | MockTerminalService | Mock-only | Rust IPC | Phase 9 |
| 25 | backgroundJobs | BackgroundJobService | MockBackgroundJobService | Mock-only | Rust IPC | Phase 9 |
| 26 | tunnel | TunnelService | MockTunnelService | Mock-only | Rust IPC | Phase 9 |
| 27 | mcpHub | McpHubService | MockMcpHubService | Mock-only | Rust IPC | Phase 8 |
| 28 | mcpServer | McpServerService | MockMcpServerService | Mock-only | Rust IPC | Phase 8 |
| 29 | skillLibrary | SkillLibraryService | MockSkillLibraryService | Mock-only | Rust IPC | Phase 2 |
| 30 | clawHub | ClawHubService | MockClawHubService | Mock-only | Rust IPC | Phase 8 |
| 31 | memoryBrowser | MemoryBrowserService | MockMemoryBrowserService | Mock-only | Rust IPC | Phase 3 |
| 32 | memoryMutation | MemoryMutationService | MockMemoryMutationService | Mock-only | Rust IPC | Phase 3 |
| 33 | memoryOrganizer | MemoryOrganizerService | MockMemoryOrganizerService | Mock-only | Rust IPC | Phase 3 |
| 34 | cronTasks | CronTaskService | MockCronTaskService | Mock-only | Rust IPC | Phase 7 |
| 35 | cronRuns | CronRunService | MockCronRunService | Mock-only | Rust IPC | Phase 7 |
| 36 | appSettings | AppSettingsService | MockAppSettingsService | Mock-only | Rust IPC | Phase 10 |
| 37 | appUpdates | AppUpdateService | MockAppUpdateService | Mock-only | Platform plugin candidate | Phase 10 |
| 38 | systemToolSettings | SystemToolSettingsService | MockSystemToolSettingsService | Mock-only | Rust IPC | Phase 9 |
| 39 | hooks | HookService | MockHookService | Mock-only | Rust IPC | Phase 9 |
| 40 | platform | PlatformPort | TauriPlatformPort | Platform adapter | Platform adapter | - |

### 矩阵说明

- **CapabilityService** (槽位 4): 当前契约包含 UI 类型（`LucideIcon`），需要拆分 UI catalog 与后端数据投影
- **AppUpdateService** (槽位 37): 当前契约为 load/check/download，不包含 install；可能使用官方 Tauri updater plugin 而非完全自定义实现
- 原路线图中的 `AgentSettingsService` 不存在；真实契约为 `AgentCatalogService` (槽位 18) 和 `DelegationService` (槽位 19)

---

## 全局 Definition of Done

每个后端迁移任务必须满足以下标准才能视为完成。

### 契约完整性
- [ ] 实现当前契约定义的所有方法（不添加未定义能力）
- [ ] Rust command 签名与 TypeScript 契约一致
- [ ] 输入参数和返回类型完整映射

### Rust 实现
- [ ] Store/service 实现业务逻辑，通过单元测试
- [ ] Command 处理器通过 `#[tauri::command]` 注册
- [ ] 错误使用统一的 `CommandError` 结构，不暴露内部细节
- [ ] 关键路径添加结构化 tracing（不泄露敏感数据）

### TypeScript Adapter
- [ ] `services/Tauri*Service.ts` 调用对应 Rust commands
- [ ] DTO mapper 处理 camelCase ↔ snake_case 转换（遵循统一规范）
- [ ] 错误边界清晰，异常转换为用户可理解的消息
- [ ] 通过 `*.test.ts` 验证 transport 层（允许 mock `invoke`）

### Composition Wiring
- [ ] `createAppServices.ts` 在适当条件下实例化 Tauri 服务
- [ ] Feature flag 或 `dataSource` 配置控制 Mock/Tauri 切换
- [ ] 保留 Mock 实现作为浏览器测试替身和回退选项

### Migration & Data
- [ ] 新 schema 使用 additive-first 策略（只添加列/表，避免破坏性变更）
- [ ] 包含旧版本数据升级测试（从 baseline 到 latest）
- [ ] 跨库写入有明确的所有者和补偿逻辑

### Acceptance Testing
- [ ] 验证正常路径（happy path）
- [ ] 验证无效输入处理
- [ ] 验证并发/stale data 场景
- [ ] 验证 rollback 恢复路径（备份/兼容读取/恢复步骤）

### Documentation
- [ ] 更新服务矩阵状态
- [ ] 记录已知限制或 deferred 能力
- [ ] 更新相关 Trellis spec（如有）

---

## 关键门禁

以下横切关注点必须在相关阶段**之前**完成，作为后续任务的前置条件。

### G1: IPC 规范化 (Phase 0)
- **范围**: 统一 wire casing 规范（camelCase vs snake_case）、结构化 `CommandError` 契约、输入验证框架
- **当前问题**: Workspace 使用 camelCase，Health/Pipeline 使用 snake_case + DTO mapper
- **要求**: 选择一种统一规范并应用到所有新 commands

### G2: 安全基础设施 (Phase 0)
- **CSP & Capability**: 最小化 Tauri capability 授权，明确 CSP 策略（当前为 `null`）
- **密钥存储**: Provider credentials 当前为明文 `secret` 字段；需要安全存储和日志脱敏
- **路径安全**: FileTree/WorkspaceDocument/Terminal/Hook/Tunnel 前必须实现路径边界检查和命令注入防护
- **ExecutionPolicy**: 外部进程/网络访问前必须完成 policy 服务

### G3: Migration 安全网 (Phase 0)
- **备份策略**: 发布前自动备份三个数据库
- **恢复路径**: 文档化回滚到旧版本的步骤（不依赖不存在的 down migration）
- **升级测试**: 每个新 migration 包含从旧版本升级的测试 fixture
- **跨库一致性**: 跨库写入使用幂等设计、明确所有者、补偿逻辑

### G4: 生命周期管理 (Phase 0)
- **Cancellation**: Streaming/process/job 服务需要统一的取消机制
- **Shutdown**: 优雅关闭清理资源（数据库连接、子进程、网络连接）
- **Backpressure**: 长时间运行或大量数据操作的流控策略
- **Crash recovery**: 异常退出后的状态恢复能力

### G5: 可观测性 (Phase 0)
- **Tracing**: 当前 tracing 已初始化但无实际调用点；关键 commands 和 migrations 需要结构化上下文
- **Metrics**: 考虑性能指标（查询延迟、并发数、错误率）
- **Privacy**: 日志和 tracing 不得泄露用户数据、密钥、路径细节

### G6: 质量门禁 (Phase 0)
- **前端测试**: Vitest 测试套件必须通过（当前 1215/1215）
- **Rust 测试**: `cargo test` 必须通过（当前 22/22）
- **Linting**: `cargo fmt --check` 和 `cargo clippy` 无警告
- **构建验证**: `pnpm build` 成功（允许大 chunk 警告）
- **IPC Smoke Test**: 真实 Tauri IPC 调用验证（不仅是 mock `invoke`）
- **CI Pipeline**: 自动化上述检查（当前仓库无 CI workflow）

### G7: Feature Rollout (Phase 0)
- **渐进式切换**: 每个 Tauri 服务独立 feature flag，不使用全局 `dataSource` 假设
- **Mock Parity**: 新 Tauri 服务与 Mock 行为一致性审计
- **Fallback 策略**: Mock 保留为浏览器测试替身和降级选项，直到 parity audit 通过

---

## 依赖原则与阶段拓扑

### 共享依赖关系

以下共享状态必须在依赖它们的服务之前完成：

- **Provider 状态**: 被 ProviderModelSettings, ChatComposer, ChatStreaming, ChatTurnQueue, AgentCatalog, StageWorkflow, MemoryOrganizer 共享
- **Skill 状态**: 被 SkillLibrary, StageWorkflow, ClawHub 共享
- **Memory 状态**: 被 MemoryBrowser, MemoryMutation, MemoryOrganizer 共享
- **File 状态**: 被 FileTree, WorkspaceDocument, ScmService, GitReview 共享
- **Chat 消息源**: 被 HistorySearch, ChatTranscript, ChatComposer, ChatStreaming, ChatContext 共享
- **Conversation catalog**: 被 ConversationCatalog, CronRun (handoff) 共享
- **Coordination runtime**: 被 ExecutionPolicy, MessageBus, Todo 共享
- **Process supervisor**: 被 Terminal, BackgroundJobs 共享
- **MCP installed sources**: McpHub 先于 McpServer

### 阶段排序规则

- 所有任务只能依赖**同阶段更早任务**或**更早阶段任务**
- 不得依赖未来阶段（禁止向前引用）
- Phase 0 的门禁任务是所有后续阶段的前置条件
- 复杂混合职责必须拆分为独立任务

### 10 阶段概览

| 阶段 | 名称 | 关键目标 | 依赖 |
|------|------|----------|------|
| Phase 0 | Backend Readiness | IPC 规范、安全基础、迁移安全网、生命周期、可观测性、质量门禁、feature rollout、CI、backend spec | - |
| Phase 1 | Chat History Core | ConversationCatalog, Transcript, HistorySearch（共用 chat-history schema） | Phase 0 |
| Phase 2 | Provider, Agent & Skill Foundations | Provider 先行；AgentCatalog+Delegation 共享 aggregate；SkillLibrary 分 read/enablement、import、authoring | Phase 0 |
| Phase 3 | Memory Vertical | Browser+Mutation 共享 store；Organizer 后置 Provider 与 memory CRUD | Phase 0, Phase 2 (Provider) |
| Phase 4 | Workspace Files & Git | 路径安全先行；FileTree+WorkspaceDocument 共享 file state；SCM → GitReview | Phase 0 |
| Phase 5 | Chat Runtime | Composer 后置 transcript/provider；Queue 后置 provider；Streaming+ToolApproval 合并；Context 后置 transcript/queue | Phase 1, Phase 2 |
| Phase 6 | Workflow & Execution Coordination | StageWorkflow 后置 Provider+Skill；ExecutionPolicy/MessageBus/Todo 共享协调基础；补齐 Pipeline lifecycle | Phase 2, Phase 5 |
| Phase 7 | Automation | CronTask 先行；CronRun execution/retry 与 chat handoff 拆分，handoff 后置 Conversation+Composer | Phase 1, Phase 5 |
| Phase 8 | MCP & Hubs | McpHub catalog/install 先于 McpServer；ClawHub 后置 SkillLibrary | Phase 0, Phase 2 |
| Phase 9 | Terminal & System Tools | Terminal+BackgroundJobs 共享 process supervisor；SystemToolSettings+Hook 共享 config aggregate；真实执行后置 ExecutionPolicy | Phase 0, Phase 6 |
| Phase 10 | App Integration & Cleanup | AppSettings、AppUpdate platform integration、Capability split decision、Mock parity audit、默认数据源切换、release smoke | 所有前序阶段 |

---

## Phase 0: Backend Readiness

**目标**: 建立后端基础设施的横切关注点，为所有后续任务提供统一的 IPC、安全、迁移、质量和可观测性基础。

**依赖**: 无

**估时**: 10-15 人日

### Task 0.1: Backend Specification

**目标**: 创建 Rust 后端编码规范文档

**契约范围**: N/A（基础设施文档）

**交付物**:
- `docs/BACKEND_SPEC.md` 或 `.trellis/specs/backend.md`
- 涵盖：命名规范、错误处理模式、测试要求、tracing 指南、性能目标

**依赖**: 无

**验收**:
- [ ] 文档涵盖 command/store/migration 编码模式
- [ ] 定义统一的错误处理和 tracing 策略
- [ ] 后续任务可参考此文档作为实施依据

**估时**: S (2-4 人日)

---

### Task 0.2: IPC 规范化

**目标**: 统一 IPC wire casing、结构化错误契约、输入验证框架

**契约范围**: 所有 Tauri commands

**交付物**:
- 选择统一的 wire casing 规范（camelCase 或 snake_case）
- 定义 `CommandError` 结构（错误码、用户消息、内部细节脱敏）
- DTO mapper 工具函数或宏
- 输入验证框架（集成到 command 层）
- 更新现有 Health/Workspace/Pipeline 命令以符合规范

**依赖**: Task 0.1

**验收**:
- [ ] 所有现有和新 commands 使用统一 casing
- [ ] `CommandError` 结构定义并应用到所有 commands
- [ ] 输入验证在 command 入口自动执行
- [ ] 更新文档说明规范

**估时**: M (4-8 人日)

---

### Task 0.3: 安全基础设施

**目标**: 最小化 Tauri capabilities、CSP 策略、密钥安全存储、路径/命令注入防护

**契约范围**: 所有涉及文件系统、外部进程、网络的 commands

**交付物**:
- 更新 `tauri.conf.json` 定义最小 capabilities（当前仅 `core` 和 `dialog`）
- 定义非 `null` 的 CSP 策略
- 实现密钥存储服务（使用系统 keychain 或加密存储）
- 路径安全模块：工作区边界检查、符号链接解析、禁止路径
- 命令注入防护：参数清理、白名单验证

**依赖**: Task 0.1

**验收**:
- [ ] Tauri capabilities 明确授权，不使用 `all` 权限
- [ ] CSP 策略阻止不安全的内联脚本和外部资源
- [ ] Provider credentials 不再明文存储
- [ ] 路径操作通过安全边界检查
- [ ] 外部命令执行使用参数数组而非字符串拼接

**估时**: L (8-15 人日)

---

### Task 0.4: Migration 安全网

**目标**: 备份策略、恢复路径、升级测试框架

**契约范围**: 所有数据库 migrations

**交付物**:
- 自动备份脚本（启动前备份三个数据库）
- 回滚文档（从备份恢复步骤）
- Migration 测试 fixture 框架（从旧版本升级到 latest）
- 跨库一致性设计指南

**依赖**: Task 0.1

**验收**:
- [ ] 启动时自动备份数据库到带时间戳的目录
- [ ] 文档化从备份恢复的步骤
- [ ] 每个新 migration 包含升级测试
- [ ] 跨库写入有明确的所有者和补偿逻辑

**估时**: M (4-8 人日)

---

### Task 0.5: 生命周期与并发管理

**目标**: 统一的取消机制、优雅关闭、背压策略

**契约范围**: Streaming, process, job 相关服务

**交付物**:
- 取消 token 传播机制（适用于长时间运行的 commands）
- 优雅关闭 handler（清理数据库连接、子进程、网络连接）
- 背压策略设计（限制并发任务数、内存使用）
- 崩溃恢复设计（异常退出后的状态恢复）

**依赖**: Task 0.1

**验收**:
- [ ] 长时间运行的操作可被取消
- [ ] 应用退出时优雅清理所有资源
- [ ] 高负载场景下有流控保护
- [ ] 异常退出后数据可恢复到一致状态

**估时**: L (8-15 人日)

---

### Task 0.6: 可观测性基础

**目标**: 结构化 tracing、性能指标、隐私保护

**契约范围**: 所有 commands 和 migrations

**交付物**:
- 为关键 commands 添加 tracing spans/events
- Migration 执行 tracing
- 性能指标收集框架（可选：延迟、并发数、错误率）
- 隐私保护规则（脱敏用户数据、密钥、路径）

**依赖**: Task 0.1

**验收**:
- [ ] 关键 commands 有结构化 tracing 输出
- [ ] Migration 执行有日志记录
- [ ] Tracing 不泄露敏感数据
- [ ] 开发和生产环境可配置 tracing 级别

**估时**: M (4-8 人日)

---

### Task 0.7: CI Pipeline 与质量门禁

**目标**: 自动化测试、linting、构建验证

**契约范围**: 整个仓库

**交付物**:
- GitHub Actions 或等效 CI workflow
- 前端测试：`pnpm test`（Vitest）
- Rust 测试：`cargo test`
- Linting：`cargo fmt --check`, `cargo clippy`
- 构建验证：`pnpm build`
- Tauri IPC smoke test（真实 IPC 调用，非 mock）

**依赖**: Task 0.1

**验收**:
- [ ] CI 在每次提交/PR 时自动运行
- [ ] 所有测试通过（前端 + Rust）
- [ ] Linting 无警告
- [ ] 构建成功
- [ ] IPC smoke test 验证基本 Tauri 通信

**估时**: M (4-8 人日)

---

### Task 0.8: Feature Rollout 框架

**目标**: 渐进式 Mock → Tauri 切换机制

**契约范围**: `createAppServices.ts` 和服务实例化逻辑

**交付物**:
- 每个服务独立的 feature flag 或配置选项
- `createAppServices.ts` 支持按服务选择 Mock/Tauri
- Mock parity audit 检查清单模板
- Fallback 策略文档

**依赖**: Task 0.1

**验收**:
- [ ] 每个服务可独立启用 Tauri 实现
- [ ] 不使用全局 `dataSource` 假设所有服务已迁移
- [ ] Mock 保留为浏览器测试替身和降级选项
- [ ] 文档说明如何切换和回滚

**估时**: S (2-4 人日)

---

**Phase 0 估时汇总**: 44-79 人日（基础：8 个任务，复杂度 S×2 + M×4 + L×2）

---

## Phase 1: Chat History Core

**目标**: 实现会话管理、聊天记录和历史搜索，共用 chat-history.sqlite3 现有 schema。

**依赖**: Phase 0

**估时**: 10-23 人日

### Task 1.1: ConversationCatalogService

**目标**: 实现会话的 CRUD 和 catalog 管理

**契约范围**: `ConversationCatalogService` 的当前所有方法
- `list`: 分页列出会话（支持过滤、排序）
- `select`: 选择当前活动会话
- `create`: 创建新会话
- `rename`: 重命名会话
- `delete`: 删除会话
- `setPinned`: 设置/取消固定
- `setShared`: 设置/取消共享

**交付物**:
- `services/conversation/catalog.rs`（基于现有 schema）
- `commands/conversation.rs`（7 个 Tauri commands）
- `services/TauriConversationCatalogService.ts`
- DTO mapper（ConversationSummary, ConversationPage 等）
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0

**验收**:
- [ ] 实现所有 7 个契约方法
- [ ] 支持分页、过滤、排序
- [ ] 固定/共享状态持久化
- [ ] 删除会话级联删除相关 segments
- [ ] 并发创建/重命名的冲突处理
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 1.2: ChatTranscriptService

**目标**: 实现聊天记录的存储和检索

**契约范围**: `ChatTranscriptService` 的当前所有方法
- `append`: 追加聊天消息段
- `load`: 加载会话的所有记录
- `loadRange`: 加载指定范围的记录
- `update`: 更新消息段内容
- `delete`: 删除消息段

**交付物**:
- `services/transcript/store.rs`（基于现有 `conversation_segments` 表）
- `commands/transcript.rs`
- `services/TauriChatTranscriptService.ts`
- DTO mapper（Segment, SegmentRange 等）
- Rust 单元测试 + TS integration tests

**依赖**: Task 1.1

**验收**:
- [ ] 实现所有契约方法
- [ ] append 操作保持段顺序和完整性
- [ ] 支持增量加载（分页/范围查询）
- [ ] update/delete 验证段所有权（属于正确的 conversation）
- [ ] 大量消息的性能验证
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 1.3: HistorySearchService

**目标**: 实现全文搜索和会话历史查询

**契约范围**: `HistorySearchService` 的当前所有方法
- `search`: 全文搜索会话和消息段（使用现有 FTS 表）
- `searchInConversation`: 在特定会话内搜索
- `getRecentConversations`: 获取最近访问的会话

**交付物**:
- `services/history/search.rs`（基于 `conversation_fts` 和 `segment_fts` 表）
- `commands/history_search.rs`
- `services/TauriHistorySearchService.ts`
- DTO mapper（SearchResult, SearchQuery 等）
- Rust 单元测试 + TS integration tests

**依赖**: Task 1.1, Task 1.2

**验收**:
- [ ] 实现所有契约方法
- [ ] FTS 查询返回相关性排序的结果
- [ ] 支持高亮匹配片段
- [ ] 搜索性能可接受（大量数据下）
- [ ] 处理特殊字符和多语言查询
- [ ] Mock parity 验证

**估时**: S (2-4 人日)

---

### Task 1.4: Chat History Integration & Rollout

**目标**: 集成三个 chat history 服务，切换默认数据源

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用 Tauri chat history 服务
- Feature flag 配置（可按服务回退到 Mock）
- 端到端测试（创建会话 → 发送消息 → 搜索历史）
- 性能基准测试（大量会话和消息）
- 迁移指南（从 Mock 到 Tauri 的数据迁移，如需要）

**依赖**: Task 1.1, Task 1.2, Task 1.3

**验收**:
- [ ] 三个服务协同工作无错误
- [ ] 性能满足预期（加载、搜索延迟）
- [ ] 用户数据完整性（无丢失或损坏）
- [ ] 可回退到 Mock 实现
- [ ] 文档更新（服务矩阵状态）

**估时**: S (2-4 人日)

---

**Phase 1 估时汇总**: 12-28 人日（4 个任务，复杂度 S×2 + M×2）

---

## Phase 2: Provider, Agent & Skill Foundations

**目标**: 实现模型提供商、Agent 配置和 Skill 库管理，为聊天运行时和工作流提供基础。

**依赖**: Phase 0

**估时**: 24-63 人日

### Task 2.1: ProviderModelSettingsService

**目标**: 实现 LLM 提供商和模型配置管理

**契约范围**: `ProviderModelSettingsService` 的当前所有方法
- `list`: 列出所有配置的提供商
- `get`: 获取特定提供商配置
- `create`: 创建新提供商配置
- `update`: 更新提供商配置
- `delete`: 删除提供商配置
- `setDefault`: 设置默认提供商

**交付物**:
- `db/migrations/config/002_provider_settings.sql`（新表）
- `services/provider/store.rs`
- `commands/provider.rs`
- `services/TauriProviderModelSettingsService.ts`
- 密钥存储集成（使用 Task 0.3 的安全存储）
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0（特别是 Task 0.3 密钥安全存储）

**验收**:
- [ ] 实现所有契约方法
- [ ] Provider credentials 使用安全存储，不明文保存
- [ ] 支持多种提供商类型（OpenAI, Anthropic, Azure, 本地等）
- [ ] 默认提供商逻辑正确
- [ ] 删除时检查依赖关系（是否被 Agent/Workflow 使用）
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 2.2: AgentCatalogService 与 DelegationService

**目标**: 实现 Agent 配置管理和委托逻辑（两个契约共享后端 aggregate）

**契约范围**:
- `AgentCatalogService`: list, get, create, update, delete, setDefault
- `DelegationService`: delegate, recall, getActiveDelegations

**交付物**:
- `db/migrations/config/003_agent_catalog.sql`（新表）
- `services/agent/catalog.rs`（共享 store）
- `services/agent/delegation.rs`（委托逻辑）
- `commands/agent.rs`
- `services/TauriAgentCatalogService.ts`
- `services/TauriDelegationService.ts`
- Rust 单元测试 + TS integration tests

**依赖**: Task 2.1（Agent 依赖 Provider 配置）

**验收**:
- [ ] 实现 AgentCatalog 所有方法
- [ ] 实现 Delegation 所有方法
- [ ] Agent 正确引用 Provider 配置
- [ ] 委托状态持久化和查询
- [ ] 删除 Agent 时处理活动委托
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 2.3: SkillLibraryService - Read & Enablement

**目标**: 实现 Skill 库的读取和启用/禁用功能

**契约范围**: `SkillLibraryService` 子集
- `list`: 列出所有 Skills
- `get`: 获取单个 Skill 详情
- `enable`: 启用 Skill
- `disable`: 禁用 Skill
- `getEnabled`: 获取已启用的 Skills

**交付物**:
- `db/migrations/config/004_skill_library.sql`（新表）
- `services/skill/library.rs`
- `commands/skill.rs`（部分）
- `services/TauriSkillLibraryService.ts`（部分实现）
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0

**验收**:
- [ ] 实现读取和启用/禁用方法
- [ ] Skill 元数据持久化
- [ ] 启用/禁用状态正确跟踪
- [ ] 处理 Skill 依赖关系（如有）
- [ ] 与现有 Skill 文件系统集成
- [ ] Mock parity 验证（部分）

**估时**: M (4-8 人日)

---

### Task 2.4: SkillLibraryService - Import

**目标**: 实现 Skill 导入功能（从文件、URL、ClawHub）

**契约范围**: `SkillLibraryService` 导入子集
- `import`: 从本地文件或 URL 导入 Skill
- `validate`: 验证 Skill 格式
- `checkUpdates`: 检查 Skill 更新

**交付物**:
- `services/skill/import.rs`
- `commands/skill.rs`（扩展）
- `services/TauriSkillLibraryService.ts`（扩展）
- Rust 单元测试 + TS integration tests

**依赖**: Task 2.3, Phase 0（Task 0.3 路径安全）

**验收**:
- [ ] 实现导入和验证方法
- [ ] 支持本地文件、HTTP URL 导入
- [ ] Skill 格式验证（SKILL.md, 元数据等）
- [ ] 路径安全检查（不导入到工作区外）
- [ ] 冲突处理（同名 Skill）
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 2.5: SkillLibraryService - Authoring

**目标**: 实现 Skill 创建和编辑功能

**契约范围**: `SkillLibraryService` 创作子集
- `create`: 创建新 Skill
- `update`: 更新 Skill 内容
- `delete`: 删除 Skill
- `export`: 导出 Skill 为 .skill 包

**交付物**:
- `services/skill/authoring.rs`
- `commands/skill.rs`（扩展）
- `services/TauriSkillLibraryService.ts`（完整实现）
- Rust 单元测试 + TS integration tests

**依赖**: Task 2.4

**验收**:
- [ ] 实现创建、更新、删除、导出方法
- [ ] Skill 文件系统和数据库同步
- [ ] 删除时清理所有相关文件
- [ ] 导出生成有效的 .skill 包
- [ ] 处理并发编辑冲突
- [ ] Mock parity 验证（完整）

**估时**: M (4-8 人日)

---

### Task 2.6: Provider, Agent, Skill Integration

**目标**: 集成 Provider、Agent、Skill 服务，验证协同工作

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用三个服务
- 端到端测试（创建 Provider → 创建 Agent → 导入/启用 Skill）
- 依赖关系验证（Agent 引用 Provider，Workflow 使用 Skill）
- 性能测试
- 迁移指南

**依赖**: Task 2.1, Task 2.2, Task 2.5

**验收**:
- [ ] 三类服务协同工作无错误
- [ ] 依赖关系正确维护
- [ ] 性能满足预期
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: S (2-4 人日)

---

**Phase 2 估时汇总**: 22-52 人日（6 个任务，复杂度 S×1 + M×5）

---

## Phase 3: Memory Vertical

**目标**: 实现记忆浏览、变更和组织功能，基于现有 memory-index.sqlite3 schema。

**依赖**: Phase 0, Phase 2 (Provider - MemoryOrganizer 依赖)

**估时**: 14-35 人日

### Task 3.1: MemoryBrowserService

**目标**: 实现记忆的浏览和读取

**契约范围**: `MemoryBrowserService` 的当前所有方法
- `list`: 列出所有记忆（支持过滤、分页）
- `get`: 获取单个记忆详情
- `search`: 搜索记忆（使用现有 FTS 表）
- `getByScope`: 按范围（global/project）获取记忆
- `getRecent`: 获取最近访问的记忆

**交付物**:
- 扩展 `services/memory/store.rs`（当前只有路径和 limits）
- `services/memory/browser.rs`
- `commands/memory.rs`
- `services/TauriMemoryBrowserService.ts`
- 文件与索引一致性检查
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0

**验收**:
- [ ] 实现所有契约方法
- [ ] FTS 搜索返回相关性排序结果
- [ ] 正确处理 global/project 范围隔离
- [ ] 文件与索引一致性验证
- [ ] 处理缺失或损坏的记忆文件
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 3.2: MemoryMutationService

**目标**: 实现记忆的创建、更新、删除

**契约范围**: `MemoryMutationService` 的当前所有方法
- `create`: 创建新记忆
- `update`: 更新记忆内容或元数据
- `delete`: 删除记忆
- `move`: 移动记忆（global ↔ project）
- `merge`: 合并多个记忆

**交付物**:
- `services/memory/mutation.rs`
- `commands/memory.rs`（扩展）
- `services/TauriMemoryMutationService.ts`
- 文件系统与索引同步逻辑
- Rust 单元测试 + TS integration tests

**依赖**: Task 3.1

**验收**:
- [ ] 实现所有契约方法
- [ ] 文件写入和索引更新原子性保证（或补偿逻辑）
- [ ] 删除时清理文件和索引
- [ ] move 操作维护范围隔离
- [ ] merge 处理冲突和重复
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 3.3: MemoryOrganizerService

**目标**: 实现记忆的 AI 辅助组织和增强

**契约范围**: `MemoryOrganizerService` 的当前所有方法
- `organize`: 自动分类和标签记忆
- `suggestRelated`: 推荐相关记忆
- `extract`: 从会话中提取可保存的记忆
- `deduplicate`: 识别和合并重复记忆

**交付物**:
- `services/memory/organizer.rs`
- `commands/memory.rs`（扩展）
- `services/TauriMemoryOrganizerService.ts`
- 集成 Provider 服务（调用 LLM API）
- Rust 单元测试 + TS integration tests

**依赖**: Task 3.2, Task 2.1 (Provider)

**验收**:
- [ ] 实现所有契约方法
- [ ] 正确调用 Provider API 进行 AI 处理
- [ ] 处理 API 失败和降级
- [ ] organize 不修改用户手动创建的标签
- [ ] deduplicate 建议合理且可撤销
- [ ] Mock parity 验证

**估时**: L (8-15 人日)

---

### Task 3.4: Memory Vertical Integration

**目标**: 集成三个 memory 服务，验证协同工作

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用三个 memory 服务
- 端到端测试（创建记忆 → 搜索 → 组织 → 更新 → 删除）
- 文件系统与索引一致性验证工具
- 性能测试（大量记忆）
- 迁移指南

**依赖**: Task 3.1, Task 3.2, Task 3.3

**验收**:
- [ ] 三个服务协同工作无错误
- [ ] 文件与索引始终同步
- [ ] 性能满足预期（搜索、加载延迟）
- [ ] AI 组织功能可用且有价值
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: S (2-4 人日)

---

**Phase 3 估时汇总**: 18-39 人日（4 个任务，复杂度 S×1 + M×2 + L×1）

---

## Phase 4: Workspace Files & Git

**目标**: 实现工作区文件操作和 Git 集成，严格遵守路径安全边界。

**依赖**: Phase 0（特别是 Task 0.3 路径安全）

**估时**: 18-47 人日

### Task 4.1: FileTreeService

**目标**: 实现工作区文件树浏览和基本操作

**契约范围**: `FileTreeService` 的当前所有方法
- `list`: 列出目录内容
- `read`: 读取文件内容
- `write`: 写入文件内容
- `delete`: 删除文件或目录
- `move`: 移动文件或目录
- `create`: 创建文件或目录
- `stat`: 获取文件元信息

**交付物**:
- `services/file/tree.rs`
- `commands/file.rs`
- `services/TauriFileTreeService.ts`
- 路径安全检查集成（使用 Task 0.3 的路径安全模块）
- 大文件流式处理
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0（Task 0.3 路径安全）

**验收**:
- [ ] 实现所有契约方法
- [ ] 所有操作通过路径边界检查
- [ ] 符号链接正确解析，不突破边界
- [ ] 大文件（>10MB）使用流式处理
- [ ] 并发读写安全
- [ ] 错误处理（权限拒绝、不存在等）
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 4.2: WorkspaceDocumentService

**目标**: 实现工作区文档的加载和保存（当前契约不包含索引/搜索）

**契约范围**: `WorkspaceDocumentService` 的当前所有方法
- `load`: 加载文档内容
- `save`: 保存文档内容
- `getRecent`: 获取最近打开的文档
- `bookmark`: 添加书签
- `removeBookmark`: 移除书签

**交付物**:
- `services/document/store.rs`
- `commands/document.rs`
- `services/TauriWorkspaceDocumentService.ts`
- 与 FileTree 共享文件状态
- Rust 单元测试 + TS integration tests

**依赖**: Task 4.1

**验收**:
- [ ] 实现所有契约方法
- [ ] 与 FileTree 正确共享文件访问
- [ ] 最近文档列表持久化
- [ ] 书签功能可用
- [ ] 处理文档被外部修改的情况
- [ ] Mock parity 验证

**估时**: S (2-4 人日)

---

### Task 4.3: ScmService

**目标**: 实现 Git 基础操作（status, diff, log）

**契约范围**: `ScmService` 的当前所有方法
- `getStatus`: 获取 Git 状态
- `getDiff`: 获取文件 diff
- `getLog`: 获取提交历史
- `getBranches`: 获取分支列表
- `getCurrentBranch`: 获取当前分支
- `getRemotes`: 获取远程仓库列表

**交付物**:
- `services/scm/git.rs`（使用 `git2` crate）
- `commands/scm.rs`
- `services/TauriScmService.ts`
- Rust 单元测试 + TS integration tests

**依赖**: Task 4.1

**验收**:
- [ ] 实现所有契约方法
- [ ] 正确解析 Git 状态和 diff
- [ ] 处理非 Git 仓库的情况
- [ ] 支持大型仓库（性能优化）
- [ ] 错误处理（损坏的仓库、权限问题）
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 4.4: GitReviewService

**目标**: 实现本地 Git review 和 viewed 状态（当前契约不包含 PR 集成）

**契约范围**: `GitReviewService` 的当前所有方法
- `startReview`: 开始 review 会话
- `markViewed`: 标记文件已查看
- `getReviewState`: 获取 review 状态
- `finishReview`: 完成 review
- `getUnviewedFiles`: 获取未查看的文件

**交付物**:
- `services/scm/review.rs`
- `commands/git_review.rs`
- `services/TauriGitReviewService.ts`
- Review 状态持久化（config.sqlite3）
- Rust 单元测试 + TS integration tests

**依赖**: Task 4.3

**验收**:
- [ ] 实现所有契约方法
- [ ] Review 状态正确持久化
- [ ] 与 Git 状态集成（检测文件变更）
- [ ] 支持多个并发 review 会话
- [ ] 清理过期的 review 状态
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 4.5: Workspace Files & Git Integration

**目标**: 集成文件和 Git 服务，验证协同工作

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用四个服务
- 端到端测试（文件编辑 → Git status → diff → review）
- 性能测试（大型仓库、大文件）
- 路径安全验证
- 迁移指南

**依赖**: Task 4.1, Task 4.2, Task 4.3, Task 4.4

**验收**:
- [ ] 四个服务协同工作无错误
- [ ] 路径安全始终有效
- [ ] 性能满足预期
- [ ] Git 操作不阻塞文件操作
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: S (2-4 人日)

---

**Phase 4 估时汇总**: 16-40 人日（5 个任务，复杂度 S×2 + M×3）

---

## Phase 5: Chat Runtime

**目标**: 实现聊天运行时的核心组件（消息组合、流式传输、工具审批、队列管理、上下文）。

**依赖**: Phase 1 (Chat History), Phase 2 (Provider)

**估时**: 26-67 人日

### Task 5.1: ChatComposerService

**目标**: 实现聊天消息的组合和准备

**契约范围**: `ChatComposerService` 的当前所有方法
- `compose`: 组合用户输入为完整的聊天请求
- `addContext`: 添加上下文信息（文件、记忆等）
- `applyTemplate`: 应用消息模板
- `validate`: 验证消息格式和内容

**交付物**:
- `services/chat/composer.rs`
- `commands/chat_composer.rs`
- `services/TauriChatComposerService.ts`
- 集成 Provider 服务（使用模型配置）
- 集成 Transcript 服务（追加到会话）
- Rust 单元测试 + TS integration tests

**依赖**: Task 1.2 (Transcript), Task 2.1 (Provider)

**验收**:
- [ ] 实现所有契约方法
- [ ] 正确组合多部分消息（文本、文件、图片等）
- [ ] 模板应用正确
- [ ] 上下文大小限制检查
- [ ] 与 Provider 配置集成
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 5.2: ChatTurnQueueService

**目标**: 实现聊天轮次的队列管理和优先级调度

**契约范围**: `ChatTurnQueueService` 的当前所有方法
- `enqueue`: 添加聊天轮次到队列
- `dequeue`: 从队列中取出轮次
- `cancel`: 取消队列中的轮次
- `getStatus`: 获取队列状态
- `setPriority`: 设置轮次优先级

**交付物**:
- `services/chat/queue.rs`
- `commands/chat_queue.rs`
- `services/TauriChatTurnQueueService.ts`
- 优先级调度逻辑
- 并发控制（限制同时运行的轮次数）
- Rust 单元测试 + TS integration tests

**依赖**: Task 2.1 (Provider), Phase 0 (Task 0.5 Cancellation)

**验收**:
- [ ] 实现所有契约方法
- [ ] 队列持久化（重启后恢复）
- [ ] 优先级调度正确
- [ ] 并发限制有效
- [ ] 取消机制可用
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 5.3: ChatStreamingService & ChatToolApprovalService

**目标**: 实现流式聊天响应和工具调用审批（两个契约共享实现）

**契约范围**:
- `ChatStreamingService`: stream, pause, resume, stop
- `ChatToolApprovalService`: requestApproval, approve, reject, getApprovalStatus

**交付物**:
- `services/chat/streaming.rs`
- `services/chat/tool_approval.rs`（共享状态）
- `commands/chat_streaming.rs`
- `commands/chat_tool_approval.rs`
- `services/TauriChatStreamingService.ts`
- `services/TauriChatToolApprovalService.ts`
- SSE 或 WebSocket 支持（流式传输）
- Rust 单元测试 + TS integration tests

**依赖**: Task 5.1 (Composer), Task 5.2 (Queue), Phase 0 (Task 0.5 Cancellation)

**验收**:
- [ ] 实现两个服务的所有方法
- [ ] 流式传输低延迟（<100ms 首字节）
- [ ] 暂停/恢复/停止功能正确
- [ ] 工具调用审批流程可用
- [ ] 处理网络中断和重连
- [ ] Mock parity 验证

**估时**: L (8-15 人日)

---

### Task 5.4: ChatContextService

**目标**: 实现聊天上下文管理（历史、文件、记忆等）

**契约范围**: `ChatContextService` 的当前所有方法
- `getContext`: 获取当前上下文
- `addFile`: 添加文件到上下文
- `removeFile`: 从上下文移除文件
- `addMemory`: 添加记忆到上下文
- `removeMemory`: 从上下文移除记忆
- `getTokenCount`: 计算上下文 token 数

**交付物**:
- `services/chat/context.rs`
- `commands/chat_context.rs`
- `services/TauriChatContextService.ts`
- 集成 Transcript（历史消息）
- 集成 FileTree（文件内容）
- 集成 MemoryBrowser（记忆）
- Token 计数器（使用 tokenizer）
- Rust 单元测试 + TS integration tests

**依赖**: Task 1.2 (Transcript), Task 5.2 (Queue), Phase 3 (Memory)

**验收**:
- [ ] 实现所有契约方法
- [ ] 正确聚合多源上下文
- [ ] Token 计数准确（±5%）
- [ ] 上下文窗口管理（截断或分段）
- [ ] 性能优化（大量文件/记忆）
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 5.5: Chat Runtime Integration

**目标**: 集成所有聊天运行时组件，实现完整的聊天流程

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用五个聊天服务
- 端到端测试（compose → enqueue → stream → tool approval → context）
- 性能测试（高并发、长对话）
- 错误恢复测试（网络中断、Provider 失败）
- 迁移指南

**依赖**: Task 5.1, Task 5.2, Task 5.3, Task 5.4

**验收**:
- [ ] 完整聊天流程无错误
- [ ] 性能满足预期（<500ms 响应时间，<100ms 首字节）
- [ ] 错误恢复正确
- [ ] 并发会话稳定
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: M (4-8 人日)

---

**Phase 5 估时汇总**: 24-55 人日（5 个任务，复杂度 M×4 + L×1）

---

## Phase 6: Workflow & Execution Coordination

**目标**: 实现工作流编排、执行策略、消息总线、待办事项管理，并补齐 Pipeline 的 lifecycle 和 execution 能力。

**依赖**: Phase 2 (Provider, Skill), Phase 5 (Chat Runtime)

**估时**: 26-67 人日

### Task 6.1: StageWorkflowService

**目标**: 实现工作流阶段的管理和编排

**契约范围**: `StageWorkflowService` 的当前所有方法
- `create`: 创建工作流
- `update`: 更新工作流配置
- `delete`: 删除工作流
- `list`: 列出工作流
- `get`: 获取工作流详情
- `execute`: 执行工作流
- `pause`: 暂停工作流
- `resume`: 恢复工作流
- `cancel`: 取消工作流

**交付物**:
- `db/migrations/config/005_stage_workflow.sql`（新表）
- `services/workflow/stage.rs`
- `commands/workflow.rs`
- `services/TauriStageWorkflowService.ts`
- 集成 Provider（AI 任务）
- 集成 SkillLibrary（Skill 调用）
- Rust 单元测试 + TS integration tests

**依赖**: Task 2.1 (Provider), Task 2.5 (Skill)

**验收**:
- [ ] 实现所有契约方法
- [ ] 工作流状态机正确（pending → running → paused/completed/failed）
- [ ] 阶段串联和并行执行
- [ ] 暂停/恢复/取消功能正确
- [ ] 与 Provider 和 Skill 集成
- [ ] Mock parity 验证

**估时**: L (8-15 人日)

---

### Task 6.2: ExecutionPolicyService

**目标**: 实现执行策略管理（权限、资源限制、审计）

**契约范围**: `ExecutionPolicyService` 的当前所有方法
- `create`: 创建策略
- `update`: 更新策略
- `delete`: 删除策略
- `list`: 列出策略
- `get`: 获取策略详情
- `evaluate`: 评估操作是否符合策略
- `audit`: 记录审计日志

**交付物**:
- `db/migrations/config/006_execution_policy.sql`（新表）
- `services/policy/execution.rs`
- `commands/policy.rs`
- `services/TauriExecutionPolicyService.ts`
- 策略评估引擎（规则匹配、条件判断）
- 审计日志持久化
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0（Task 0.3 安全基础设施）

**验收**:
- [ ] 实现所有契约方法
- [ ] 策略规则正确评估（文件访问、网络请求、进程执行等）
- [ ] 审计日志完整且可查询
- [ ] 性能影响可接受（评估延迟 <10ms）
- [ ] 与其他服务集成（FileTree, Terminal, Hook 等）
- [ ] Mock parity 验证

**估时**: L (8-15 人日)

---

### Task 6.3: MessageBusService

**目标**: 实现服务间消息总线和事件分发

**契约范围**: `MessageBusService` 的当前所有方法
- `publish`: 发布消息
- `subscribe`: 订阅主题
- `unsubscribe`: 取消订阅
- `getMessages`: 获取消息历史
- `clear`: 清空消息

**交付物**:
- `services/bus/message.rs`
- `commands/message_bus.rs`
- `services/TauriMessageBusService.ts`
- 主题路由和过滤
- 持久化订阅（重启后恢复）
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0

**验收**:
- [ ] 实现所有契约方法
- [ ] 消息路由正确（发布/订阅模式）
- [ ] 支持通配符订阅（如 `chat.*`）
- [ ] 消息持久化（可选）
- [ ] 性能满足预期（低延迟、高吞吐）
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 6.4: TodoService

**目标**: 实现待办事项管理（任务状态跟踪）

**契约范围**: `TodoService` 的当前所有方法
- `create`: 创建待办事项
- `update`: 更新待办事项
- `delete`: 删除待办事项
- `list`: 列出待办事项
- `get`: 获取待办事项详情
- `markComplete`: 标记完成
- `markIncomplete`: 标记未完成

**交付物**:
- `db/migrations/chat-history/013_todos.sql`（新表，属于会话上下文）
- `services/todo/store.rs`
- `commands/todo.rs`
- `services/TauriTodoService.ts`
- Rust 单元测试 + TS integration tests

**依赖**: Phase 1 (ConversationCatalog - Todo 属于会话)

**验收**:
- [ ] 实现所有契约方法
- [ ] Todo 与会话关联正确
- [ ] 状态变更持久化
- [ ] 支持优先级和截止日期（如契约包含）
- [ ] 批量操作可用
- [ ] Mock parity 验证

**估时**: S (2-4 人日)

---

### Task 6.5: Pipeline Lifecycle & Execution

**目标**: 补齐 Pipeline 服务的 lifecycle 和 execution 能力（当前只有 ledger 查询）

**契约范围**: `PipelineService` 未实现方法
- `queryLifecycle`: 查询 pipeline 生命周期状态
- `mutateLifecycle`: 变更 pipeline 状态
- `execute`: 执行 pipeline

**交付物**:
- 扩展 `services/pipeline/store.rs`
- `services/pipeline/lifecycle.rs`
- `services/pipeline/execution.rs`
- 更新 `commands/pipeline.rs`
- 更新 `services/TauriPipelineService.ts`
- Rust 单元测试 + TS integration tests

**依赖**: Task 6.1 (Workflow), Task 6.2 (Policy)

**验收**:
- [ ] 实现所有未实现方法
- [ ] Lifecycle 状态机正确
- [ ] Execution 与 Workflow 和 Policy 集成
- [ ] 已有 ledger 查询不受影响
- [ ] 性能满足预期
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 6.6: Workflow & Coordination Integration

**目标**: 集成工作流、策略、消息总线、待办事项和 Pipeline

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用五个服务
- 端到端测试（创建工作流 → 策略评估 → 执行 → 消息通知 → Todo 更新）
- 性能测试
- 迁移指南

**依赖**: Task 6.1, Task 6.2, Task 6.3, Task 6.4, Task 6.5

**验收**:
- [ ] 所有服务协同工作无错误
- [ ] 策略正确拦截不合规操作
- [ ] 消息总线事件正确分发
- [ ] Todo 状态与工作流同步
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: S (2-4 人日)

---

**Phase 6 估时汇总**: 28-62 人日（6 个任务，复杂度 S×2 + M×2 + L×2）

---

## Phase 7: Automation (Cron)

**目标**: 实现定时任务管理和执行，包括与聊天系统的集成。

**依赖**: Phase 1 (Conversation - handoff), Phase 5 (Composer - handoff)

**估时**: 10-23 人日

### Task 7.1: CronTaskService

**目标**: 实现定时任务的配置和管理

**契约范围**: `CronTaskService` 的当前所有方法
- `create`: 创建定时任务
- `update`: 更新定时任务
- `delete`: 删除定时任务
- `list`: 列出定时任务
- `get`: 获取定时任务详情
- `enable`: 启用定时任务
- `disable`: 禁用定时任务

**交付物**:
- `db/migrations/config/007_cron_tasks.sql`（新表）
- `services/cron/task.rs`
- `commands/cron_task.rs`
- `services/TauriCronTaskService.ts`
- Cron 表达式解析和验证
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0

**验收**:
- [ ] 实现所有契约方法
- [ ] Cron 表达式正确解析（支持秒级精度）
- [ ] 任务配置持久化
- [ ] 启用/禁用状态正确跟踪
- [ ] 验证任务配置有效性
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 7.2: CronRunService - Execution & Retry

**目标**: 实现定时任务的执行和重试逻辑

**契约范围**: `CronRunService` 执行相关方法
- `execute`: 执行定时任务
- `retry`: 重试失败的任务
- `cancel`: 取消运行中的任务
- `getStatus`: 获取执行状态
- `list`: 列出执行历史

**交付物**:
- `db/migrations/config/008_cron_runs.sql`（新表）
- `services/cron/run.rs`
- `services/cron/executor.rs`
- `commands/cron_run.rs`（部分）
- `services/TauriCronRunService.ts`（部分）
- 调度器（基于 cron 表达式触发）
- 重试策略（指数退避）
- Rust 单元测试 + TS integration tests

**依赖**: Task 7.1, Phase 0 (Task 0.5 Cancellation)

**验收**:
- [ ] 实现执行相关方法
- [ ] 定时触发准确（±1秒）
- [ ] 重试策略正确（最大次数、退避时间）
- [ ] 取消机制可用
- [ ] 执行历史持久化
- [ ] Mock parity 验证（部分）

**估时**: M (4-8 人日)

---

### Task 7.3: CronRunService - Chat Handoff

**目标**: 实现定时任务执行结果到聊天会话的交接

**契约范围**: `CronRunService` handoff 相关方法
- `handoffToChat`: 将执行结果发送到聊天会话
- `getHandoffStatus`: 获取交接状态

**交付物**:
- `services/cron/handoff.rs`
- 更新 `commands/cron_run.rs`
- 更新 `services/TauriCronRunService.ts`
- 集成 ConversationCatalog（创建或选择会话）
- 集成 ChatComposer（发送消息）
- Rust 单元测试 + TS integration tests

**依赖**: Task 7.2, Task 1.1 (ConversationCatalog), Task 5.1 (ChatComposer)

**验收**:
- [ ] 实现 handoff 相关方法
- [ ] 执行结果正确格式化为聊天消息
- [ ] 支持创建新会话或发送到现有会话
- [ ] 失败时不阻塞 cron 执行
- [ ] Handoff 历史可追溯
- [ ] Mock parity 验证（完整）

**估时**: S (2-4 人日)

---

### Task 7.4: Cron Integration

**目标**: 集成定时任务管理和执行，验证完整自动化流程

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用两个 cron 服务
- 端到端测试（创建任务 → 触发执行 → 重试 → handoff 到聊天）
- 性能测试（大量任务并发执行）
- 可靠性测试（应用重启后恢复调度）
- 迁移指南

**依赖**: Task 7.1, Task 7.2, Task 7.3

**验收**:
- [ ] Cron 服务协同工作无错误
- [ ] 调度准确且稳定
- [ ] 重启后恢复调度（不重复执行）
- [ ] Handoff 到聊天流畅
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: S (2-4 人日)

---

**Phase 7 估时汇总**: 12-28 人日（4 个任务，复杂度 S×2 + M×2）

---

## Phase 8: MCP & Hubs

**目标**: 实现 MCP 服务器管理、ClawHub 集成。

**依赖**: Phase 0, Phase 2 (SkillLibrary - ClawHub)

**估时**: 14-35 人日

### Task 8.1: McpHubService

**目标**: 实现 MCP 服务器的 catalog 和安装管理

**契约范围**: `McpHubService` 的当前所有方法
- `list`: 列出可用的 MCP 服务器
- `search`: 搜索 MCP 服务器
- `get`: 获取 MCP 服务器详情
- `install`: 安装 MCP 服务器
- `uninstall`: 卸载 MCP 服务器
- `update`: 更新 MCP 服务器

**交付物**:
- `db/migrations/config/009_mcp_hub.sql`（新表）
- `services/mcp/hub.rs`
- `commands/mcp_hub.rs`
- `services/TauriMcpHubService.ts`
- MCP 注册表集成（本地或远程 catalog）
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0（Task 0.3 路径安全）

**验收**:
- [ ] 实现所有契约方法
- [ ] Catalog 数据正确加载和缓存
- [ ] 安装路径安全检查
- [ ] 版本管理和更新检查
- [ ] 卸载清理所有相关文件
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 8.2: McpServerService

**目标**: 实现 MCP 服务器的生命周期管理和通信

**契约范围**: `McpServerService` 的当前所有方法
- `start`: 启动 MCP 服务器
- `stop`: 停止 MCP 服务器
- `restart`: 重启 MCP 服务器
- `getStatus`: 获取服务器状态
- `listRunning`: 列出运行中的服务器
- `call`: 调用 MCP 服务器方法

**交付物**:
- `services/mcp/server.rs`
- `services/mcp/lifecycle.rs`
- `services/mcp/transport.rs`（stdio/HTTP 通信）
- `commands/mcp_server.rs`
- `services/TauriMcpServerService.ts`
- 进程管理（启动、监控、重启、停止）
- Rust 单元测试 + TS integration tests

**依赖**: Task 8.1, Phase 0 (Task 0.3 安全基础设施, Task 0.5 生命周期管理)

**验收**:
- [ ] 实现所有契约方法
- [ ] 服务器进程正确管理（启动、停止、清理）
- [ ] stdio 和 HTTP transport 都可用
- [ ] 崩溃后自动重启（可配置）
- [ ] 通信错误处理和重试
- [ ] Mock parity 验证

**估时**: L (8-15 人日)

---

### Task 8.3: ClawHubService

**目标**: 实现 ClawHub Skill 市场集成

**契约范围**: `ClawHubService` 的当前所有方法
- `search`: 搜索 ClawHub Skills
- `get`: 获取 Skill 详情
- `download`: 下载 Skill
- `publish`: 发布 Skill 到 ClawHub
- `update`: 更新已发布的 Skill
- `listPublished`: 列出用户发布的 Skills

**交付物**:
- `services/clawhub/client.rs`
- `commands/clawhub.rs`
- `services/TauriClawHubService.ts`
- ClawHub API 集成（HTTP 客户端）
- 与 SkillLibrary 集成（下载后安装）
- Rust 单元测试 + TS integration tests

**依赖**: Task 2.5 (SkillLibrary), Phase 0

**验收**:
- [ ] 实现所有契约方法
- [ ] ClawHub API 正确调用
- [ ] 下载的 Skill 自动安装到 SkillLibrary
- [ ] 发布前验证 Skill 格式
- [ ] 处理网络错误和 API 限流
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 8.4: MCP & Hubs Integration

**目标**: 集成 MCP 和 ClawHub 服务，验证协同工作

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用三个服务
- 端到端测试（搜索 MCP 服务器 → 安装 → 启动 → 调用；搜索 Skill → 下载 → 安装）
- 性能测试
- 迁移指南

**依赖**: Task 8.1, Task 8.2, Task 8.3

**验收**:
- [ ] 三个服务协同工作无错误
- [ ] MCP 服务器稳定运行
- [ ] ClawHub 集成流畅
- [ ] 性能满足预期
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: S (2-4 人日)

---

**Phase 8 估时汇总**: 18-43 人日（4 个任务，复杂度 S×1 + M×2 + L×1）

---

## Phase 9: Terminal & System Tools

**目标**: 实现终端管理、后台任务、隧道、系统工具设置和 Hook，必须后置 ExecutionPolicy。

**依赖**: Phase 0（特别是 Task 0.3 安全基础设施）, Phase 6 (ExecutionPolicy)

**估时**: 26-67 人日

### Task 9.1: TerminalService & BackgroundJobService

**目标**: 实现终端会话管理和后台任务监控（共享进程 supervisor）

**契约范围**:
- `TerminalService`: create, destroy, sendInput, readOutput, resize, list
- `BackgroundJobService`: start, stop, list, getStatus, getLogs

**交付物**:
- `db/migrations/config/010_terminal_jobs.sql`（新表）
- `services/process/supervisor.rs`（共享进程管理）
- `services/terminal/session.rs`
- `services/job/background.rs`
- `commands/terminal.rs`
- `commands/background_job.rs`
- `services/TauriTerminalService.ts`
- `services/TauriBackgroundJobService.ts`
- PTY 支持（终端模拟）
- 进程输出捕获和日志
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0 (Task 0.3 安全基础设施, Task 0.5 生命周期管理), Phase 6 (Task 6.2 ExecutionPolicy)

**验收**:
- [ ] 实现两个服务的所有方法
- [ ] 终端交互正确（输入/输出、调整大小）
- [ ] 后台任务稳定运行
- [ ] 进程清理完整（退出时杀死子进程）
- [ ] ExecutionPolicy 正确拦截危险命令
- [ ] Mock parity 验证

**估时**: L (8-15 人日)

---

### Task 9.2: TunnelService

**目标**: 实现端口转发和隧道管理

**契约范围**: `TunnelService` 的当前所有方法
- `create`: 创建隧道
- `destroy`: 销毁隧道
- `list`: 列出活动隧道
- `getStatus`: 获取隧道状态
- `forward`: 设置端口转发规则

**交付物**:
- `services/tunnel/manager.rs`
- `commands/tunnel.rs`
- `services/TauriTunnelService.ts`
- 端口转发实现（本地 ↔ 远程）
- 隧道状态监控
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0 (Task 0.3 安全基础设施), Phase 6 (Task 6.2 ExecutionPolicy)

**验收**:
- [ ] 实现所有契约方法
- [ ] 端口转发正确工作
- [ ] 支持本地和远程端口绑定
- [ ] 连接失败时自动重试或通知
- [ ] ExecutionPolicy 控制隧道创建权限
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 9.3: SystemToolSettingsService & HookService

**目标**: 实现系统工具配置和 Hook 管理（共享配置 aggregate）

**契约范围**:
- `SystemToolSettingsService`: get, set, list, reset
- `HookService`: register, unregister, list, trigger, getHistory

**交付物**:
- `db/migrations/config/011_system_tools_hooks.sql`（新表）
- `services/system/tool_settings.rs`
- `services/hook/manager.rs`
- `commands/system_tool.rs`
- `commands/hook.rs`
- `services/TauriSystemToolSettingsService.ts`
- `services/TauriHookService.ts`
- Hook 触发机制（事件驱动）
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0 (Task 0.3 安全基础设施), Phase 6 (Task 6.2 ExecutionPolicy)

**验收**:
- [ ] 实现两个服务的所有方法
- [ ] 工具设置正确持久化
- [ ] Hook 注册和触发正确
- [ ] Hook 执行通过 ExecutionPolicy 检查
- [ ] Hook 历史可追溯
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 9.4: Terminal & System Tools Integration

**目标**: 集成终端、后台任务、隧道、系统工具设置和 Hook

**契约范围**: N/A（集成任务）

**交付物**:
- 更新 `createAppServices.ts` 启用五个服务
- 端到端测试（创建终端 → 运行命令 → 后台任务 → 隧道 → Hook 触发）
- 安全测试（ExecutionPolicy 拦截）
- 性能测试
- 迁移指南

**依赖**: Task 9.1, Task 9.2, Task 9.3

**验收**:
- [ ] 所有服务协同工作无错误
- [ ] ExecutionPolicy 正确保护危险操作
- [ ] 性能满足预期
- [ ] 进程管理稳定（无泄漏）
- [ ] 可回退到 Mock 实现
- [ ] 文档更新

**估时**: S (2-4 人日)

---

**Phase 9 估时汇总**: 18-43 人日（4 个任务，复杂度 S×1 + M×2 + L×1）

---

## Phase 10: App Integration & Cleanup

**目标**: 实现应用级设置、更新服务，处理 Capability 拆分决策，执行 Mock parity audit，切换默认数据源，准备发布。

**依赖**: 所有前序阶段

**估时**: 14-35 人日

### Task 10.1: AppSettingsService

**目标**: 实现应用级设置管理

**契约范围**: `AppSettingsService` 的当前所有方法
- `get`: 获取应用设置
- `set`: 设置应用配置
- `reset`: 重置为默认值
- `list`: 列出所有设置项
- `export`: 导出设置
- `import`: 导入设置

**交付物**:
- `db/migrations/config/012_app_settings.sql`（新表）
- `services/app/settings.rs`
- `commands/app_settings.rs`
- `services/TauriAppSettingsService.ts`
- 设置验证和迁移
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0

**验收**:
- [ ] 实现所有契约方法
- [ ] 设置正确持久化
- [ ] 导入/导出功能完整
- [ ] 设置变更时通知相关服务
- [ ] 验证设置值有效性
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 10.2: AppUpdateService

**目标**: 实现应用更新检查和下载（考虑使用 Tauri updater plugin）

**契约范围**: `AppUpdateService` 的当前所有方法
- `checkForUpdates`: 检查更新
- `downloadUpdate`: 下载更新
- `getUpdateStatus`: 获取更新状态
- （注意：契约不包含 `install`，安装可能由 Tauri updater plugin 自动处理）

**交付物**:
- 评估是否使用 `@tauri-apps/plugin-updater`
- 如需自定义：`services/app/update.rs`, `commands/app_update.rs`
- `services/TauriAppUpdateService.ts`
- 更新下载和验证（签名检查）
- Rust 单元测试 + TS integration tests

**依赖**: Phase 0

**验收**:
- [ ] 实现契约方法（或使用 plugin）
- [ ] 更新检查正确（版本比较）
- [ ] 下载可靠（断点续传、校验）
- [ ] 安装流程文档化
- [ ] 回滚机制可用
- [ ] Mock parity 验证

**估时**: M (4-8 人日)

---

### Task 10.3: CapabilityService Split Decision

**目标**: 决定 CapabilityService 的拆分策略（UI catalog vs 后端数据投影）

**契约范围**: `CapabilityService` 的当前所有方法（包含 `LucideIcon` UI 类型）
- `list`: 列出所有 capabilities
- `get`: 获取 capability 详情
- `check`: 检查权限

**交付物**:
- 拆分设计文档（如需拆分）
- 后端实现（仅数据投影部分）或保留 Frontend retained 决策
- 更新服务矩阵状态

**依赖**: 所有前序阶段（了解完整后端能力）

**验收**:
- [ ] 决策文档完整（拆分 vs 保留前端）
- [ ] 如拆分，后端部分实现完整
- [ ] UI catalog 与后端数据投影边界清晰
- [ ] 服务矩阵更新

**估时**: S (2-4 人日)

---

### Task 10.4: Mock Parity Audit

**目标**: 审计所有 Tauri 服务与 Mock 服务的行为一致性

**契约范围**: 所有 40 个服务槽

**交付物**:
- Parity audit 报告（每个服务的差异清单）
- 修复关键不一致
- 已知限制文档
- 测试覆盖率报告

**依赖**: 所有服务实现完成

**验收**:
- [ ] 所有服务执行 parity audit
- [ ] 关键差异已修复或文档化
- [ ] 测试覆盖率 ≥80%
- [ ] 用户可见行为一致

**估时**: M (4-8 人日)

---

### Task 10.5: Default DataSource Switch

**目标**: 将默认数据源从 Mock 切换到 Tauri

**契约范围**: `createAppServices.ts` 和相关配置

**交付物**:
- 更新 `createAppServices.ts` 默认使用 Tauri 服务
- Feature flag 配置（允许按服务回退）
- 回滚指南
- 发布说明

**依赖**: Task 10.4 (Mock Parity Audit)

**验收**:
- [ ] 默认启动使用 Tauri 服务
- [ ] Feature flag 可切换回 Mock
- [ ] 回滚流程验证
- [ ] 用户迁移指南完整

**估时**: S (2-4 人日)

---

### Task 10.6: Release Smoke Test & Documentation

**目标**: 执行完整的发布前测试和文档更新

**契约范围**: 整个应用

**交付物**:
- Release smoke test 清单
- 端到端测试（所有主要功能）
- 性能基准测试
- 安全审计
- 用户文档更新
- 服务矩阵最终状态更新

**依赖**: 所有前序任务

**验收**:
- [ ] 所有 smoke tests 通过
- [ ] 性能满足目标
- [ ] 无已知严重缺陷
- [ ] 文档完整且准确
- [ ] 发布准备就绪

**估时**: M (4-8 人日)

---

**Phase 10 估时汇总**: 20-48 人日（6 个任务，复杂度 S×2 + M×4）

---

## 估时汇总

### 按阶段统计

| 阶段 | 任务数 | 估时范围（人日） | 关键里程碑 |
|------|--------|------------------|-----------|
| Phase 0: Backend Readiness | 8 | 44-79 | IPC/安全/迁移/质量基础 |
| Phase 1: Chat History Core | 4 | 12-28 | 会话、记录、搜索 |
| Phase 2: Provider, Agent & Skill | 6 | 22-52 | Provider、Agent、Skill 管理 |
| Phase 3: Memory Vertical | 4 | 18-39 | 记忆浏览、变更、组织 |
| Phase 4: Workspace Files & Git | 5 | 16-40 | 文件操作、Git 集成 |
| Phase 5: Chat Runtime | 5 | 24-55 | 消息组合、流式、队列 |
| Phase 6: Workflow & Execution | 6 | 28-62 | 工作流、策略、协调 |
| Phase 7: Automation | 4 | 12-28 | 定时任务、执行、handoff |
| Phase 8: MCP & Hubs | 4 | 18-43 | MCP 管理、ClawHub |
| Phase 9: Terminal & System Tools | 4 | 18-43 | 终端、任务、隧道、Hook |
| Phase 10: App Integration | 6 | 20-48 | 应用设置、更新、审计 |

### 总计

- **总任务数**: 56 个任务
- **总估时**: 232-517 人日
- **中位估时**: ~375 人日（按中值计算）
- **团队规模假设**: 2-4 名全职 Rust/TypeScript 工程师
- **预估日历时间**: 6-12 个月（考虑并行开发和测试）

### 复杂度分布

- **S (Small, 2-4 人日)**: 14 个任务
- **M (Medium, 4-8 人日)**: 33 个任务
- **L (Large, 8-15 人日)**: 9 个任务

### 风险因素

可能增加估时的因素：
- 跨库事务一致性问题（需要更多补偿逻辑）
- 性能优化需求（大数据集、高并发）
- 安全审计发现的问题修复
- MCP 协议集成复杂度
- 现有 Mock 服务的未文档化行为
- 用户数据迁移的边缘情况

可能减少估时的因素：
- 使用官方 Tauri plugins（updater, dialog 等）
- 复用现有 Rust 库（git2, tokio, serde 等）
- 明确的契约边界（不添加未定义能力）
- 已有的测试基础设施

---

## 参考资料

### Tauri v2 官方文档
- [Tauri v2 指南](https://v2.tauri.app/start/)
- [Tauri 命令](https://v2.tauri.app/develop/calling-rust/)
- [Tauri 事件系统](https://v2.tauri.app/develop/inter-process-communication/)
- [Tauri 安全性](https://v2.tauri.app/security/)

### Rust 生态系统
- [tokio](https://tokio.rs/) - 异步运行时
- [serde](https://serde.rs/) - 序列化/反序列化
- [sqlx](https://github.com/launchbadge/sqlx) - SQL 工具包
- [git2](https://github.com/rust-lang/git2-rs) - libgit2 绑定
- [tracing](https://github.com/tokio-rs/tracing) - 结构化日志

### 项目仓库
- 基线提交: `b8f4143`
- 审查分支: `master`
- 契约目录: `src/contracts/`
- Mock 服务: `src/services/Mock*.ts`
- Tauri 后端: `src-tauri/src/`

---

## 版本历史

### v1.1 (2026-07-26)
- **准确性修正**: 更正服务统计（40 槽位，35 Mock 文件），修正成熟度分类
- **完整性增强**: 添加 ClawHub/MemoryOrganizer，移除不存在的 AgentSettings
- **契约对齐**: 修正 ConversationCatalog/GitReview/Pipeline 能力范围
- **依赖重组**: 修正倒置依赖，明确共享状态关系，10 阶段拓扑
- **门禁添加**: IPC/安全/迁移/生命周期/可观测性/质量/rollout 7 大门禁
- **估时更新**: 基于实际任务复杂度，总计 232-517 人日
- **文档标准化**: 使用 Tauri v2 文档，移除误导性标记

### v1.0 (早期版本)
- 初始路线图，包含不准确的统计和依赖关系

---

## 附录：服务矩阵快速参考

### IPC Complete (2)
Health, Workspace

### IPC Partial (1)
Pipeline (仅 ledger 查询)

### Platform Adapter (1)
PlatformPort

### Mock-only 待迁移 (36)
ConversationCatalog, HistorySearch, ChatTranscript, ChatComposer, ChatStreaming, ChatToolApproval, ChatTurnQueue, ChatContext, FileTree, WorkspaceDocument, ScmService, GitReview, ProviderModelSettings, AgentCatalog, Delegation, StageWorkflow, ExecutionPolicy, MessageBus, Todo, Terminal, BackgroundJob, Tunnel, McpHub, McpServer, SkillLibrary, ClawHub, MemoryBrowser, MemoryMutation, MemoryOrganizer, CronTask, CronRun, AppSettings, AppUpdate, SystemToolSettings, Hook, Capability (split decision)

---

## 结语

本路线图基于 2026-07-26 的仓库状态（提交 `b8f4143`），提供了从 Mock 到 Tauri Rust 后端的完整迁移路径。它优先保证准确性和可执行性，不承诺超出现有契约的产品能力。

实施中应灵活调整：
- 根据团队能力和业务优先级调整阶段顺序
- 每个阶段结束后执行增量发布和用户反馈收集
- 持续更新本文档以反映实际进展和发现的问题
- 保持 Mock 实现作为浏览器测试替身和降级选项

**下一步行动**: 执行 Phase 0 的门禁任务，为后续迁移建立坚实基础。
