# NonaCode 后端实现路线图

> 将前端 Mock 服务迁移到 Tauri Rust 后端的实现计划
> 创建时间: 2026-07-25

---

## 项目概况

### 当前状态
- 前端服务契约: 40个接口定义
- Mock 实现: 71个 Mock 服务
- Tauri 后端实现: 4个服务（Health, Pipeline, Workspace, PlatformPort）
- 后端技术栈: Rust + Tauri + SQLite + rusqlite_migration

### 架构层次
```
前端层 (React/TypeScript)
  ↓ contracts/*.ts (服务契约)
  ↓ services/Mock*.ts (当前Mock实现)
  ↓ services/Tauri*.ts (目标真实实现)
  ↓ @tauri-apps/api (IPC桥接)
后端层 (Rust/Tauri)
  ↓ commands/*.rs (Tauri命令处理器)
  ↓ services/*.rs (业务逻辑)
  ↓ db/*.rs (数据持久化)
```

---

## 实现原则

### 开发流程
1. **分支隔离**: 每个任务独立开发分支 `feat/backend-<task-name>`
2. **增量测试**: 每个任务完成后编写单元测试和集成测试
3. **合并策略**: 测试通过后合并到 master，一个任务一次提交
4. **向后兼容**: 新实现必须兼容现有前端接口契约

### 测试要求
- Rust 单元测试: `#[cfg(test)] mod tests`
- 前端集成测试: 对应的 `*.test.ts` 文件
- 手动验证: 在真实应用中测试核心场景

---

## 任务分组

### 阶段 1: 基础设施层 (Foundation)
核心数据模型和存储机制，为上层服务提供支撑。

#### Task 1.1: 数据库 Schema 扩展
- **分支**: `feat/backend-db-schema`
- **目标**: 扩展 SQLite schema，支持会话、记忆、设置等表
- **交付物**:
  - `db/migrations/*.sql` - 新增表结构
  - `db/schema.rs` - Rust 数据模型
- **依赖**: 无
- **预估**: 2-3天

#### Task 1.2: 会话存储服务 (ConversationStore)
- **分支**: `feat/backend-conversation-store`
- **目标**: 实现会话的增删改查存储层
- **交付物**:
  - `services/conversation/store.rs`
  - `services/conversation/mod.rs`
  - 单元测试
- **依赖**: Task 1.1
- **预估**: 2天

#### Task 1.3: 记忆存储服务 (MemoryStore 增强)
- **分支**: `feat/backend-memory-store-enhance`
- **目标**: 扩展现有 MemoryStore，支持浏览、变更、组织操作
- **交付物**:
  - `services/memory/store.rs` 扩展
  - `services/memory/browser.rs`
  - `services/memory/mutation.rs`
  - 单元测试
- **依赖**: Task 1.1
- **预估**: 3天

---

### 阶段 2: 核心业务服务 (Core Services)
实现应用主要功能的服务层。

#### Task 2.1: 会话目录服务 (ConversationCatalogService)
- **分支**: `feat/backend-conversation-catalog`
- **目标**: 实现前端 ConversationCatalogService 契约
- **交付物**:
  - `commands/conversation.rs`
  - Tauri IPC 命令绑定
  - `services/TauriConversationCatalogService.ts`
  - 集成测试
- **依赖**: Task 1.2
- **预估**: 3天
- **接口**:
  ```rust
  #[tauri::command]
  async fn list_conversations(input: ConversationListInput) -> Result<ConversationPage>
  async fn create_conversation(input: CreateConversationInput) -> Result<ConversationSummary>
  async fn rename_conversation(input: RenameConversationInput) -> Result<ConversationSummary>
  async fn delete_conversation(input: ConversationScopedInput) -> Result<ConversationDeleteResult>
  async fn set_conversation_pinned(input: SetConversationPinnedInput) -> Result<ConversationSummary>
  async fn set_conversation_shared(input: SetConversationSharedInput) -> Result<ConversationSummary>
  ```

#### Task 2.2: 聊天记录服务 (ChatTranscriptService)
- **分支**: `feat/backend-chat-transcript`
- **目标**: 实现聊天历史记录的存储和检索
- **交付物**:
  - `services/transcript/store.rs`
  - `commands/transcript.rs`
  - `services/TauriChatTranscriptService.ts`
  - 集成测试
- **依赖**: Task 1.2
- **预估**: 3天

#### Task 2.3: 记忆浏览服务 (MemoryBrowserService)
- **分支**: `feat/backend-memory-browser`
- **目标**: 实现记忆的浏览和读取
- **交付物**:
  - `commands/memory.rs`
  - `services/TauriMemoryBrowserService.ts`
  - 集成测试
- **依赖**: Task 1.3
- **预估**: 2天

#### Task 2.4: 记忆变更服务 (MemoryMutationService)
- **分支**: `feat/backend-memory-mutation`
- **目标**: 实现记忆的创建、更新、删除
- **交付物**:
  - `commands/memory.rs` 扩展
  - `services/TauriMemoryMutationService.ts`
  - 集成测试
- **依赖**: Task 2.3
- **预估**: 2天

---

### 阶段 3: 设置与配置 (Settings & Config)
应用配置、用户偏好、提供商设置等。

#### Task 3.1: 应用设置服务 (AppSettingsService)
- **分支**: `feat/backend-app-settings`
- **目标**: 持久化应用级别设置
- **交付物**:
  - `services/settings/app_settings.rs`
  - `commands/settings.rs`
  - `services/TauriAppSettingsService.ts`
- **依赖**: Task 1.1
- **预估**: 2天

#### Task 3.2: Agent 设置服务 (AgentSettingsService)
- **分支**: `feat/backend-agent-settings`
- **目标**: Agent 配置管理
- **交付物**:
  - `services/settings/agent_settings.rs`
  - `commands/settings.rs` 扩展
  - `services/TauriAgentSettingsService.ts`
- **依赖**: Task 3.1
- **预估**: 2天

#### Task 3.3: 模型提供商设置 (ProviderModelSettingsService)
- **分支**: `feat/backend-provider-settings`
- **目标**: 管理 LLM 提供商和模型配置
- **交付物**:
  - `services/settings/provider_settings.rs`
  - `commands/provider.rs`
  - `services/TauriProviderModelSettingsService.ts`
- **依赖**: Task 3.1
- **预估**: 3天

---

### 阶段 4: 文件与版本控制 (File & VCS)
文件系统操作和 Git 集成。

#### Task 4.1: 文件树服务 (FileTreeService)
- **分支**: `feat/backend-file-tree`
- **目标**: 工作空间文件树的浏览和操作
- **交付物**:
  - `services/file/tree.rs`
  - `commands/file.rs`
  - `services/TauriFileTreeService.ts`
- **依赖**: 无
- **预估**: 3天

#### Task 4.2: SCM 服务 (ScmService)
- **分支**: `feat/backend-scm`
- **目标**: Git 基础操作（status, diff, log）
- **交付物**:
  - `services/scm/git.rs`
  - `commands/scm.rs`
  - `services/TauriScmService.ts`
  - 依赖: `git2` crate
- **依赖**: 无
- **预估**: 4天

#### Task 4.3: Git 审查服务 (GitReviewService)
- **分支**: `feat/backend-git-review`
- **目标**: Pull Request 和代码审查功能
- **交付物**:
  - `services/scm/review.rs`
  - `commands/git_review.rs`
  - `services/TauriGitReviewService.ts`
- **依赖**: Task 4.2
- **预估**: 3天

---

### 阶段 5: 扩展与集成 (Extensions & Integrations)
MCP、终端、钩子等扩展功能。

#### Task 5.1: 终端服务 (TerminalService)
- **分支**: `feat/backend-terminal`
- **目标**: 终端会话管理和命令执行
- **交付物**:
  - `services/terminal/session.rs`
  - `commands/terminal.rs`
  - `services/TauriTerminalService.ts`
  - 依赖: `tokio::process` 或 `pty-process`
- **依赖**: 无
- **预估**: 4天

#### Task 5.2: MCP Server 服务 (McpServerService)
- **分支**: `feat/backend-mcp-server`
- **目标**: MCP 服务器生命周期管理
- **交付物**:
  - `services/mcp/server.rs`
  - `commands/mcp.rs`
  - `services/TauriMcpServerService.ts`
- **依赖**: 无
- **预估**: 4天

#### Task 5.3: MCP Hub 服务 (McpHubService)
- **分支**: `feat/backend-mcp-hub`
- **目标**: MCP 工具注册和调用分发
- **交付物**:
  - `services/mcp/hub.rs`
  - `commands/mcp.rs` 扩展
  - `services/TauriMcpHubService.ts`
- **依赖**: Task 5.2
- **预估**: 3天

#### Task 5.4: 钩子服务 (HookService)
- **分支**: `feat/backend-hook`
- **目标**: 生命周期钩子的注册和执行
- **交付物**:
  - `services/hook/registry.rs`
  - `commands/hook.rs`
  - `services/TauriHookService.ts`
- **依赖**: 无
- **预估**: 3天

---

### 阶段 6: 后台任务与自动化 (Background & Automation)
定时任务、后台作业、待办事项。

#### Task 6.1: 后台作业服务 (BackgroundJobService)
- **分支**: `feat/backend-background-job`
- **目标**: 异步任务调度和状态跟踪
- **交付物**:
  - `services/job/scheduler.rs`
  - `commands/job.rs`
  - `services/TauriBackgroundJobService.ts`
- **依赖**: 无
- **预估**: 4天

#### Task 6.2: Cron 任务服务 (CronTaskService)
- **分支**: `feat/backend-cron-task`
- **目标**: 定时任务的创建和管理
- **交付物**:
  - `services/cron/task.rs`
  - `commands/cron.rs`
  - `services/TauriCronTaskService.ts`
  - 依赖: `tokio-cron-scheduler` 或 `croner` 集成
- **依赖**: Task 6.1
- **预估**: 3天

#### Task 6.3: Cron 执行服务 (CronRunService)
- **分支**: `feat/backend-cron-run`
- **目标**: 定时任务执行记录和历史
- **交付物**:
  - `services/cron/run.rs`
  - `commands/cron.rs` 扩展
  - `services/TauriCronRunService.ts`
- **依赖**: Task 6.2
- **预估**: 2天

#### Task 6.4: 待办事项服务 (TodoService)
- **分支**: `feat/backend-todo`
- **目标**: 任务管理和状态跟踪
- **交付物**:
  - `services/todo/store.rs`
  - `commands/todo.rs`
  - `services/TauriTodoService.ts`
- **依赖**: Task 1.1
- **预估**: 2天

---

### 阶段 7: 高级功能 (Advanced Features)
代理、工作流、隧道等复杂功能。

#### Task 7.1: Agent 目录服务 (AgentCatalogService)
- **分支**: `feat/backend-agent-catalog`
- **目标**: Agent 发现、配置、调度
- **交付物**:
  - `services/agent/catalog.rs`
  - `commands/agent.rs`
  - `services/TauriAgentCatalogService.ts`
- **依赖**: Task 3.2
- **预估**: 4天

#### Task 7.2: 工作流服务 (StageWorkflowService)
- **分支**: `feat/backend-stage-workflow`
- **目标**: 多阶段工作流编排
- **交付物**:
  - `services/workflow/engine.rs`
  - `commands/workflow.rs`
  - `services/TauriStageWorkflowService.ts`
- **依赖**: Task 7.1
- **预估**: 5天

#### Task 7.3: 委派服务 (DelegationService)
- **分支**: `feat/backend-delegation`
- **目标**: 任务委派和子 Agent 管理
- **交付物**:
  - `services/delegation/dispatcher.rs`
  - `commands/delegation.rs`
  - `services/TauriDelegationService.ts`
- **依赖**: Task 7.1
- **预估**: 4天

#### Task 7.4: 隧道服务 (TunnelService)
- **分支**: `feat/backend-tunnel`
- **目标**: 本地开发服务器的隧道暴露
- **交付物**:
  - `services/tunnel/manager.rs`
  - `commands/tunnel.rs`
  - `services/TauriTunnelService.ts`
- **依赖**: 无
- **预估**: 3天

---

### 阶段 8: 聊天与流式传输 (Chat & Streaming)
实时聊天、流式响应、工具调用等。

#### Task 8.1: 聊天编辑器服务 (ChatComposerService)
- **分支**: `feat/backend-chat-composer`
- **目标**: 聊天输入草稿管理
- **交付物**:
  - `services/chat/composer.rs`
  - `commands/chat.rs`
  - `services/TauriChatComposerService.ts`
- **依赖**: Task 1.2
- **预估**: 2天

#### Task 8.2: 聊天上下文服务 (ChatContextService)
- **分支**: `feat/backend-chat-context`
- **目标**: 上下文窗口管理和优化
- **交付物**:
  - `services/chat/context.rs`
  - `commands/chat.rs` 扩展
  - `services/TauriChatContextService.ts`
- **依赖**: Task 8.1
- **预估**: 3天

#### Task 8.3: 聊天流式服务 (ChatStreamingService)
- **分支**: `feat/backend-chat-streaming`
- **目标**: SSE/WebSocket 流式响应
- **交付物**:
  - `services/chat/streaming.rs`
  - `commands/chat.rs` 扩展
  - `services/TauriChatStreamingService.ts`
  - 依赖: `tokio::sync::mpsc` 或 Tauri Event 系统
- **依赖**: Task 8.2
- **预估**: 5天

#### Task 8.4: 聊天工具审批服务 (ChatToolApprovalService)
- **分支**: `feat/backend-chat-tool-approval`
- **目标**: 工具调用的用户确认流程
- **交付物**:
  - `services/chat/tool_approval.rs`
  - `commands/chat_tool.rs`
  - `services/TauriChatToolApprovalService.ts`
- **依赖**: Task 8.3
- **预估**: 3天

#### Task 8.5: 聊天轮次队列服务 (ChatTurnQueueService)
- **分支**: `feat/backend-chat-turn-queue`
- **目标**: 聊天轮次的排队和并发控制
- **交付物**:
  - `services/chat/turn_queue.rs`
  - `commands/chat.rs` 扩展
  - `services/TauriChatTurnQueueService.ts`
- **依赖**: Task 8.3
- **预估**: 3天

---

### 阶段 9: 搜索与组织 (Search & Organization)
历史搜索、技能库、工作空间文档等。

#### Task 9.1: 历史搜索服务 (HistorySearchService)
- **分支**: `feat/backend-history-search`
- **目标**: 全文搜索聊天历史
- **交付物**:
  - `services/search/history.rs`
  - `commands/search.rs`
  - `services/TauriHistorySearchService.ts`
  - 可选依赖: `tantivy` 或 SQLite FTS5
- **依赖**: Task 2.2
- **预估**: 4天

#### Task 9.2: 技能库服务 (SkillLibraryService)
- **分支**: `feat/backend-skill-library`
- **目标**: 技能脚本的管理和检索
- **交付物**:
  - `services/skill/library.rs`
  - `commands/skill.rs`
  - `services/TauriSkillLibraryService.ts`
- **依赖**: 无
- **预估**: 3天

#### Task 9.3: 工作空间文档服务 (WorkspaceDocumentService)
- **分支**: `feat/backend-workspace-doc`
- **目标**: 工作空间级别文档的索引和搜索
- **交付物**:
  - `services/workspace/document.rs`
  - `commands/workspace.rs` 扩展
  - `services/TauriWorkspaceDocumentService.ts`
- **依赖**: Task 4.1
- **预估**: 3天

---

### 阶段 10: 系统集成与优化 (System Integration)
剩余的系统级服务和优化。

#### Task 10.1: 执行策略服务 (ExecutionPolicyService)
- **分支**: `feat/backend-execution-policy`
- **目标**: 权限、沙箱、执行策略管理
- **交付物**:
  - `services/policy/execution.rs`
  - `commands/policy.rs`
  - `services/TauriExecutionPolicyService.ts`
- **依赖**: 无
- **预估**: 3天

#### Task 10.2: 消息总线服务 (MessageBusService)
- **分支**: `feat/backend-message-bus`
- **目标**: 进程内事件分发和订阅
- **交付物**:
  - `services/bus/message_bus.rs`
  - `commands/bus.rs`
  - `services/TauriMessageBusService.ts`
- **依赖**: 无
- **预估**: 3天

#### Task 10.3: 应用更新服务 (AppUpdateService)
- **分支**: `feat/backend-app-update`
- **目标**: 自动更新检查和安装
- **交付物**:
  - `services/update/updater.rs`
  - `commands/update.rs`
  - `services/TauriAppUpdateService.ts`
  - 依赖: Tauri updater plugin
- **依赖**: 无
- **预估**: 3天

#### Task 10.4: 系统工具设置服务 (SystemToolSettingsService)
- **分支**: `feat/backend-system-tool-settings`
- **目标**: 系统工具路径和配置
- **交付物**:
  - `services/settings/system_tool.rs`
  - `commands/settings.rs` 扩展
  - `services/TauriSystemToolSettingsService.ts`
- **依赖**: Task 3.1
- **预估**: 2天

---

## 任务汇总

### 按阶段统计
| 阶段 | 任务数 | 预估时间 | 优先级 |
|------|--------|----------|--------|
| 1. 基础设施层 | 3 | 7-8天 | 🔥 Critical |
| 2. 核心业务服务 | 4 | 10天 | 🔥 Critical |
| 3. 设置与配置 | 3 | 7天 | ⚡ High |
| 4. 文件与版本控制 | 3 | 10天 | ⚡ High |
| 5. 扩展与集成 | 4 | 14天 | ⚡ High |
| 6. 后台任务与自动化 | 4 | 11天 | 🔶 Medium |
| 7. 高级功能 | 4 | 16天 | 🔶 Medium |
| 8. 聊天与流式传输 | 5 | 16天 | ⚡ High |
| 9. 搜索与组织 | 3 | 10天 | 🔶 Medium |
| 10. 系统集成与优化 | 4 | 11天 | 🔵 Low |

**总计**: 37个任务，预估 112-120 个工作日

---

## 实施建议

### 短期目标（1-2个月）
优先完成阶段 1-2，确保核心数据模型和会话管理可用。
- ✅ 数据库 Schema 扩展
- ✅ 会话存储和目录服务
- ✅ 聊天记录服务
- ✅ 记忆浏览和变更服务

### 中期目标（3-4个月）
完成阶段 3-5，实现设置、文件、扩展功能。
- ✅ 应用和 Agent 设置
- ✅ 文件树和 SCM 服务
- ✅ 终端和 MCP 集成
- ✅ 钩子系统

### 长期目标（5-6个月）
完成剩余阶段，实现高级功能和优化。
- ✅ 后台任务和定时调度
- ✅ Agent 和工作流引擎
- ✅ 聊天流式传输和工具调用
- ✅ 搜索和文档索引
- ✅ 系统集成和更新

---

## 技术债务与改进

### 当前 Mock 服务待清理
完成每个 Tauri 服务后，删除对应的 Mock 实现：
- [ ] 删除 `services/Mock*.ts` 文件
- [ ] 更新 `app/createAppServices.ts` 使用 Tauri 实现
- [ ] 更新前端测试使用真实后端或测试替身

### 性能优化方向
- [ ] 数据库连接池优化
- [ ] 频繁查询的缓存层
- [ ] 大文件操作的流式处理
- [ ] 并发任务的资源限制

### 安全加固
- [ ] 敏感数据加密存储
- [ ] IPC 参数验证和清理
- [ ] 文件系统访问权限检查
- [ ] 命令注入防护

---

## 附录

### 参考资料
- [Tauri Command Documentation](https://tauri.app/v1/guides/features/command/)
- [rusqlite Documentation](https://docs.rs/rusqlite/)
- [tokio Async Runtime](https://docs.rs/tokio/)

### 工具链
- Rust 版本: 1.77.2+
- Tauri CLI: 2.x
- 数据库迁移: rusqlite_migration 1.x
- 测试框架: cargo test + vitest

---

**文档版本**: v1.0  
**最后更新**: 2026-07-25  
**维护者**: NonaCode Backend Team
