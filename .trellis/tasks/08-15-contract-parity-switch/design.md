# Design: Contract Parity And Default Data Source Switch (Task 10.4.1)

## 1. 审计方法与证据

本任务逐槽审计 40 个 `AppServices` slots 的「真实实现 vs Mock 可见行为」，并按 feature 键核对默认数据源、独立回退与 composition 测试。审计证据：

- 契约方法清单：`node .trellis/scripts/verify_contracts.mjs` 生成的 `contract-methods.md`（40 contract 文件 / 40 slots，全量方法签名）。
- 状态与 owner：`BACKEND_ROADMAP.md` 服务矩阵（SERVICE-MATRIX 区块）+ 各垂直切片任务的「实际交付/已知限制」。
- capability 投影：`src/domain/*.ts` capability 常量与 `src/services/Tauri*.ts` 的 `getCapabilities()`（真实变体）vs Mock capability（`mock-scenario`/`session-only` 变体）。
- 已知差异：`.trellis/spec/backend/{history-search,chat-history-data,compatibility-decisions}.md` 与各任务「已知限制」块。
- Composition 核对：`src/app/createAppServices.ts` 逐键路由 + `createAppServices.test.ts` / `runtimeConfig.test.ts` 断言。

**结论先行**：36 个 feature 键全部 IPC complete，desktop 默认 Tauri、浏览器回退 Mock、逐键回退 Mock；`capability` 为 Retained frontend 固定 Mock 投影；`platform` 为 Retained platform adapter（随 effectiveSource 路由）；`chatToolApproval` 为 IPC partial 且与 `chatStreaming` 共享 feature 键（按现状保留）。**Mock 全部保留不删**。

## 2. Parity Matrix（40 槽）

状态定义沿用路线图：`IPC complete` = 注册 command + Tauri adapter + runtime feature key + composition 选择 + 边界/回退测试齐备；`IPC partial` = 只覆盖契约子集或 composition 未完成；`Retained` = 有意保留在 frontend/platform 层。

| # | 槽 | 契约 | 状态 | Owner | 真实实现 | Mock 实现 | 契约方法覆盖 | 已知差异（详见 §3） |
|---|---|---|---|---|---|---|---|---|
| 1 | `health` | `HealthService` | IPC complete | Phase 0 gate | `TauriHealthService`（`health_check`） | `MockHealthService`（scenario runtime） | `check` 1/1 | 数据源：scenario vs 真实进程 |
| 2 | `workspace` | `WorkspaceService` | IPC complete | Phase 0 gate | `TauriWorkspaceService`（config DB catalog + workspace guard） | `MockWorkspaceService` | `list/add/remove/setActive/refresh` 5/5 | 持久化：config DB vs session |
| 3 | `pipeline` | `PipelineService` | IPC complete | Tasks 6.4.1, Phase 0 gate | `TauriPipelineService`（chat-history ledger + `pipeline_lifecycle` 表） | `MockPipelineService` | `capabilities/queryActive/queryDetail/queryLifecycle/mutateLifecycle/create` 6/6 | capabilities：`execution=unavailable` 两端一致；`lifecycleMutations=simulated`；apply 只记录不写工作空间 |
| 4 | `capability` | `CapabilityService` | Retained | Task 10.3.1 | 无（frontend 层 fixture 投影） | `MockCapabilityService`（fixture，含 Lucide icon） | 5/5 方法 frontend 投影，无 IPC | 始终 Mock（有意保留） |
| 5 | `conversationCatalog` | `ConversationCatalogService` | IPC complete | Task 1.1.1 | `TauriConversationCatalogService`（`chatHistory`/`chatHistoryActiveConversation`） | `MockConversationCatalogService`（共享 `MockChatMessageStore`） | `list/select/create/rename/delete/setPinned/setShared` 7/7 | 持久化：chat-history DB vs 内存；seed：DB 惰性/集成 fixture vs Mock fixture |
| 6 | `historySearch` | `HistorySearchService` | IPC complete | Task 1.3.1 | `TauriHistorySearchService`（FTS5 trigram + rank） | `MockHistorySearchService`（substring + chrono sort） | `search/loadSegment` 2/2 | 匹配/排序/片段差异（§3） |
| 7 | `chatTranscript` | `ChatTranscriptService` | IPC complete | Task 1.2.1 | `TauriChatTranscriptService`（`messages_json` 只读投影） | `MockChatTranscriptService` | `listMessages` 1/1 | 损坏段语义仅真实侧存在；分页游标 parity |
| 8 | `chatComposer` | `ChatComposerService` | IPC complete | Task 5.1.1 | `TauriChatComposerService`（首个真实消息 writer） | `MockChatComposerService` | `loadConfiguration/sendMessage` 2/2 | workingDirectories/attachmentCandidates/单段 0/无 requestId 幂等 |
| 9 | `chatStreaming` | `ChatStreamingService` | IPC complete | Task 5.3.1 | `TauriChatStreamingService`（reqwest SSE + OpenAI/Anthropic adapter + Tauri Channel） | `MockChatStreamingService`（scripted scenario 事件） | `startResponse/stopResponse/retryResponse` 3/3 | 真实网络 vs 脚本；provider 判定简化；未 wiremock |
| 10 | `chatToolApproval` | `ChatToolApprovalService` | IPC partial | Task 5.3.1 | `TauriChatToolApprovalService`（3 命令已接） | Mock 侧与 `MockChatStreamingService` 共享实例 | `getScopeState/followScope/decideToolCall` 3/3 命令已接；**完整 tool gate 留待后续** | 与 `chatStreaming` 共享 feature 键；decide/follow 当前返回合理空状态 |
| 11 | `chatTurnQueue` | `ChatTurnQueueService` | IPC complete | Task 5.2.1 | `TauriChatTurnQueueService`（queue 表 + 重启恢复 + 并发上限 1） | `MockChatTurnQueueService` | `list/enqueue/remove/pause/resume/claimNext/complete/block` 8/8 | estimated_tokens 简化（len/4）；无 requestId 幂等 |
| 12 | `chatContext` | `ChatContextService` | IPC complete | Task 5.4.1 | `TauriChatContextService`（checkpoint 表 + LLM summarize + 失败模板 fallback） | `MockChatContextService`（同步 snapshot source） | `getScopeState/compact/followScope` 3/3 | memory/skills source 固定值；自动 compaction 简化；Tauri queue 模式下 Mock context 用空快照源 |
| 13 | `fileTree` | `FileTreeService` | IPC complete | Task 4.1.1 | `TauriFileTreeService`（filesystem walk + atomic 操作 + revision 计数） | `MockFileTreeService`（共享 `MockWorkspaceFileStore`） | `capabilities/load/refresh/create/rename/delete` 6/6 | 真实文件系统 vs fixture 树；图片仅真实侧 unsupported |
| 14 | `workspaceDocument` | `WorkspaceDocumentService` | IPC complete | Task 4.1.1 | `TauriWorkspaceDocumentService`（filesystem read/save + atomic write） | `MockWorkspaceDocumentService` | `capabilities/load/save` 3/3 | fixture 内容 vs 真实文件；图片 `unsupported`（只读） |
| 15 | `scm` | `ScmService` | IPC complete | Task 4.2.1 | `TauriScmService`（gix 只读） | `MockScmService`（共享 `MockGitRepositoryStore`） | `capabilities/load/history` 3/3 | staged 未实现；取消未实现；additions/deletions 恒 0；ahead/behind 恒 0；`.git` 上溯不限制 |
| 16 | `gitReview` | `GitReviewService` | IPC complete | Task 4.3.1 | `TauriGitReviewService`（gix diff + 纯内存 viewed state） | `MockGitReviewService` | `capabilities/diff/review/setViewed` 4/4 | 与 `scm` 共享 feature 键；单 hunk diff；commit changes 行级计数恒 0；viewed state 重启清空（与 Mock 一致） |
| 17 | `providerModelSettings` | `ProviderModelSettingsService` | IPC complete | Task 2.1.1 | `TauriProviderModelSettingsService`（config DB + process-local preview） | `MockProviderModelSettingsService` | `loadSettings/mutateSettings/previewImport/applyImport` 4/4 | preview 仅 process-local；凭据元数据脱敏（secret 不跨 IPC） |
| 18 | `agentCatalog` | `AgentCatalogService` | IPC complete | Task 2.2.1 | `TauriAgentCatalogService`（config DB aggregate） | `MockAgentSettingsService`（共享 `MockAgentSettingsStore`） | `loadCatalog/mutateCatalog` 2/2 | 持久化：config DB vs 内存 |
| 19 | `delegation` | `DelegationService` | IPC complete | Task 2.2.1 | `TauriDelegationService`（config-backed validation/receipt 模拟） | Mock 侧与 AgentCatalog 共享实例；混源时 `SourceMismatchDelegationService` fail-closed | `testDelegation` 1/1 | `executionOccurred=false` 两端一致；混源 fail-closed（§4） |
| 20 | `stageWorkflow` | `StageWorkflowService` | IPC complete | Task 6.1.1 | `TauriStageWorkflowService`（config DB per-workspace aggregate + 3 revision 乐观锁） | `MockStageWorkflowService`（共享 `MockStageWorkflowStore`） | `loadWorkflow/mutateWorkflow/restoreDefaults` 3/3 | 持久化：config DB vs 内存；seed 4 默认 stage 两端一致 |
| 21 | `executionPolicy` | `ExecutionPolicyService` | IPC complete | Task 6.2.1 | `TauriExecutionPolicyService`（config DB 双乐观锁 + enforcement 内部 API） | Mock 侧共享 `MockExecutionCoordinationService` | `loadPolicy/updateStagePolicy/restorePolicyDefaults` 3/3 | enforcement 内部 API 不暴露 IPC；`evaluate_process/evaluate_network` 恒 deny |
| 22 | `messageBus` | `MessageBusService` | IPC complete | Task 6.3.1 | `TauriMessageBusService`（config DB 双乐观锁 + Agent identity 校验 + 冻结身份快照） | Mock 侧共享 coordination service | `loadMessages/sendMessage` 2/2 | 持久化：config DB vs 内存 |
| 23 | `todo` | `TodoService` | IPC complete | Task 6.3.1 | `TauriTodoService`（config DB 单乐观锁 + domain 状态转移） | Mock 侧共享 coordination service | `loadTodos/mutateTodo` 2/2 | 持久化：config DB vs 内存 |
| 24 | `terminal` | `TerminalService` | IPC complete | Task 9.1.1 | `TauriTerminalService`（config DB 确定性模拟 supervisor） | `MockTerminalJobsService`（共享 `MockTerminalJobsStore`） | `getCapabilities/loadSessions/createSession/submitInput/resizeSession/stopSession/closeSession` 7/7 | 无真实进程；`execution=simulated`/`hostExecution=disabled`；running 状态重启后仍 running（确定性恢复） |
| 25 | `backgroundJobs` | `BackgroundJobService` | IPC complete | Task 9.1.1 | `TauriBackgroundJobService`（与 terminal 共享 store） | `MockTerminalJobsService` | `getCapabilities/loadJobs/startJob/stopJob` 4/4 | 同上（无真实进程/任务） |
| 26 | `tunnel` | `TunnelService` | IPC complete | Task 9.2.1 | `TauriTunnelService`（config DB 确定性模拟 tunnel） | `MockTunnelService`（共享 `MockTunnelStore`） | `getCapabilities/load/create/stop` 4/4 | 无监听器/网络；`exposure=simulated`/`hostExecution/networkExposure=disabled`；active 重启后仍 active |
| 27 | `mcpHub` | `McpHubService` | IPC complete | Task 8.1.1 | `TauriMcpHubService`（config DB catalog cache + 两阶段安装状态机） | `MockMcpHubService`（共享 `MockMcpHubStore`） | `getCapabilities/browse/install` 3/3 | `installation=simulated`/`networkAccess=disabled`；installing 仅 install 事务内可见 |
| 28 | `mcpServer` | `McpServerService` | IPC complete | Task 8.2.1, 8.2.2 | `TauriMcpServerService`（config DB catalog + 确定性模拟 lifecycle/test/diagnose + fixture tool discovery） | `MockMcpServerService` | `getCapabilities/load/create/update/delete/enable/disable/restart/testConnection/diagnose/listTools` 11/11 | `mutations=real`；`lifecycle/connectionTest=simulated`；`toolExecution/hostExecution/networkAccess=disabled`；`tools_revision/tools_json` 预留列恒 NULL |
| 29 | `skillLibrary` | `SkillLibraryService` | IPC complete | Tasks 2.3.1-2.3.3 | `TauriSkillLibraryService`（config DB aggregate + filesystem authoring） | `MockSkillLibraryService` | `getCapabilities/load/setEnablement/loadPreview/importSkill/createSkill/validateSkill/packageSkill/deleteSkill` 9/9 | `authoring/validation=filesystem`、`packaging=filesystem-artifact`、`stageBinding=unavailable`（真实）vs Mock stage binding；`networkAccess=disabled` |
| 30 | `clawHub` | `ClawHubService` | IPC complete | Task 8.3.1 | `TauriClawHubService`（config DB catalog cache + mutation 同步 canonical SkillLibrary） | `MockClawHubService`（共享 `MockSkillLibraryStore`） | `getCapabilities/browse/loadDetail/mutate` 4/4 | `installation/update/conflictResolution=simulated`；detail=fixture；真实库初始全 not-installed（Mock fixture 预置 installed/conflict/protected 态） |
| 31 | `memoryBrowser` | `MemoryBrowserService` | IPC complete | Task 3.1.1 | `TauriMemoryBrowserService`（memory index `memory_meta`/FTS 只读投影） | `MockMemoryBrowserService`（共享 `MockMemoryStore`） | `browse/read` 2/2 | FTS trigram vs 子串；查询 ≥3 codepoints 两端一致（08-05 修复）；片段/排序差异 |
| 32 | `memoryMutation` | `MemoryMutationService` | IPC complete | Task 3.1.1 | `TauriMemoryMutationService`（memory index + app-owned body files + catalog revision） | `MockMemoryMutationService` | `create/update/delete/accept` 4/4 | 真实文件/索引 vs 内存；损坏文件恢复仅真实侧 |
| 33 | `memoryOrganizer` | `MemoryOrganizerService` | IPC complete | Tasks 3.2.1, 3.2.2 | `TauriMemoryOrganizerService`（config DB aggregate + memory-index quota） | `MockMemoryOrganizerService` | `listModels/readSettings/updateSettings/readQuota/listHistory/readRun/runNow/apply/clearHistory/clearMemory` 10/10 | runNow 决策为 fixture（无 LLM，直到 Phase 5）；nextRunAt parity 已钉死 |
| 34 | `cronTasks` | `CronTaskService` | IPC complete | Task 7.1.1 | `TauriCronTaskService`（config DB catalog + enablement） | `MockCronTaskService`（共享 `MockCronTaskStore`） | `load/create/update/delete/enable/disable/reset` 7/7 | 持久化：config DB vs 内存 |
| 35 | `cronRuns` | `CronRunService` | IPC complete | Tasks 7.2.1, 7.2.2 | `TauriCronRunService`（config DB run history + attempt/retryOf 链 + 重启恢复 + Prompt handoff 跨服务协调） | `MockCronRunService` | `load/run/retry/handoff/reset` 5/5 | `scheduler/mutations/logs/results/retry/promptHandoff=simulated`；跨库协调（chat history + config DB） |
| 36 | `appSettings` | `AppSettingsService` | IPC complete | Task 10.1.1 | `TauriAppSettingsService`（config DB application-scoped 单例 + 独立 revision） | `MockAppSettingsService`（共享 `MockAppSettingsStore`） | `loadSettings/mutateSettings` 2/2 | 主题偏好持久化但不改宿主 OS 主题；通知/退出确认只记录偏好（capabilities 如实投影） |
| 37 | `appUpdates` | `AppUpdateService` | IPC complete | Task 10.2.1 | `TauriAppUpdateService`（config DB updates 块 + 确定性模拟 check/download） | `MockAppUpdateService` | `loadUpdate/checkForUpdates/downloadUpdate` 3/3 | `check/download=simulated`；无网络/签名/install；版本数据为 fixture（0.1.0/0.2.0），未接 cargo 元数据 |
| 38 | `systemToolSettings` | `SystemToolSettingsService` | IPC complete | Task 9.3.1 | `TauriSystemToolSettingsService`（config DB 单例 + 6 条权限目录） | `MockSystemToolSettingsService`（共享 `MockSystemToolsStore`） | `load/setPermission/reset` 3/3 | 只记录配置不执行工具；`execution/hostExecution=disabled`；`policy` session-only vs config |
| 39 | `hooks` | `HookService` | IPC complete | Task 9.3.1 | `TauriHookService`（config DB 单例 + 4 条 enablement 目录） | `MockHookService` | `load/setEnabled/reset` 3/3 | 只记录开关不注册/运行 hook；`registration=disabled`；`configuration=simulated` |
| 40 | `platform` | `PlatformPort` | Retained platform adapter | Task 10.3.1 | `TauriPlatformPort`（Tauri dialog plugin directory/confirm） | `MockPlatformPort`（确定性 fixture 结果） | `directory`/`confirm` 2 ports | OS 原生对话框即权限边界；Mock 结果可自动化、真实对话框不可自动化 |

## 3. Known Differences（真实 vs Mock，R4）

### 3.1 语义差异

| 槽 | 差异 | 方向 | 状态 |
|---|---|---|---|
| `historySearch` | 匹配：case-insensitive substring vs FTS5 trigram MATCH | Mock→Tauri | Acceptable（fuzzy match 是 feature），见 `history-search.md` |
| `historySearch` | 排序：chrono DESC vs FTS `ORDER BY rank` | Mock→Tauri | Acceptable（relevance 是 feature） |
| `historySearch` | 片段：112 字符居中窗口 vs FTS `snippet()` ~28 tokens | Mock→Tauri | Acceptable（minor visual diff） |
| `historySearch` | 空查询：Controller 短路 vs store 永不收到空查询 | Parity | 上游处理一致 |
| `memoryBrowser` | 匹配：子串 vs FTS trigram；片段窗口/排序与 historySearch 同型差异 | Mock→Tauri | Acceptable；查询 ≥3 codepoints 已在 08-05 两端对齐 |
| `chatStreaming` | 真实网络 SSE + provider adapter vs scripted scenario 事件；usage/timing 真实 vs 脚本 | Mock→Tauri | Acceptable（真实行为）；provider kind 判定简化（id 含 "anthropic" → Anthropic，否则 OpenAI） |
| `chatContext` | Tauri queue 模式下 Mock context 用空快照源（不报告 sending/token）；权威队列状态在 Rust 侧 | Mock→Tauri | Documented（5.2.1） |
| `chatComposer` | `workingDirectories` 真实后端仅 workspace 根目录（Mock fixture 有更多子目录）；`attachmentCandidates` 真实端恒空 | Mock→Tauri | Documented（5.1.1） |
| `pipeline` | apply-result 只记录 detail 不写工作空间/Git/worktree（两端一致）；`execution=unavailable` | Parity | 两端一致 |
| `chatToolApproval` | 完整 tool gate（streaming 循环内 oneshot await + decide resolve）未实现；`getScopeState/followScope/decideToolCall` 返回合理空状态 | Tauri 侧缺失 | 留待后续（matrix 保持 IPC partial） |
| `terminal`/`backgroundJobs`/`tunnel` | 确定性模拟 supervisor/tunnel（config DB 持久化）；running/active 状态重启后仍为 running/active（模拟语义） | 真实侧为模拟 | Documented（9.1.1/9.2.1） |

### 3.2 Capabilities 差异

| 槽 | Mock capability | Tauri capability |
|---|---|---|
| `fileTree`/`workspaceDocument` | `source=mock-scenario`、`persistence=memory` | `source=filesystem`、`persistence=filesystem` |
| `scm`/`gitReview` | `source=mock-scenario`、`persistence=memory` | `source=tauri-git`、`persistence=filesystem`（`reviewState=memory` 两端一致） |
| `pipeline` | `execution=unavailable`、`lifecycleMutations=simulated` | 同左（`source=tauri-ledger`） |
| `terminal`/`backgroundJobs` | `adapter=mock-scenario`、`persistence=session-only` | `adapter=tauri`、`persistence=config`、`execution=simulated`、`hostExecution=disabled` |
| `tunnel` | `adapter=mock-scenario`、`persistence=session-only` | `adapter=tauri`、`persistence=config`、`exposure=simulated`、`hostExecution/networkExposure=disabled` |
| `mcpHub` | `installation=simulated`（Mock 变体） | `adapter=tauri`、`persistence=config`、`installation=simulated`、`networkAccess=disabled` |
| `mcpServer` | Mock 变体 | `adapter=tauri`、`persistence=config`、`mutations=real`、`lifecycle/connectionTest=simulated`、`diagnostics/toolDiscovery=fixture`、`toolExecution/hostExecution/networkAccess=disabled` |
| `skillLibrary` | Mock 变体（含 stage binding） | `adapter=tauri`、`persistence=config`、`authoring/validation=filesystem`、`packaging=filesystem-artifact`、`stageBinding=unavailable`、`networkAccess=disabled` |
| `clawHub` | Mock 变体 | `adapter=tauri`、`persistence=config`、`installation/update/conflictResolution=simulated`、`librarySync=canonical-skill-library`、`networkAccess/filesystemAccess/packageExecution=disabled` |
| `cronRuns` | Mock 变体 | `adapter=tauri`、`persistence=config`、`scheduler/mutations/logs/results/retry/promptHandoff=simulated` |
| `systemToolSettings` | `adapter=mock-scenario`、`persistence=session-only` | `adapter=tauri`、`persistence=config`、`execution/hostExecution=disabled` |
| `hooks` | `adapter=mock-scenario`、`persistence=session-only` | `adapter=tauri`、`persistence=config`、`configuration=simulated`、`execution/registration=disabled` |
| `appUpdates` | `check/download=simulated` | `adapter=tauri`、`persistence=config`、`check/download=simulated`（无网络/签名/install） |
| `appSettings` | `adapter=mock`、`persistence=session` | `adapter=tauri`、`persistence=config`（theme/language/general=persisted、about=real） |

### 3.3 Seed 差异

- `chatComposer`：真实后端所有用户消息追加到 `segment_index=0`（多段滚动留待后续）；Mock 同构。
- `clawHub`：真实 Skill library 从应用自有目录扫描开始（空目录 = 空 catalog），真实 ClawHub 初始投影全部 `not-installed`；Mock fixture 预置 installed/conflict/protected-conflict 状态（需要先在真实库 install/create 同名 Skill 才会出现，语义与 domain 逐一致）。
- `appUpdates`：`currentVersion/latestVersion` 为确定性 fixture（0.1.0/0.2.0），未接 cargo 包版本（10.5.1 可接真实元数据）。
- `appSettings`/`systemToolSettings`/`hooks`/`terminal`/`tunnel`：config DB 惰性 seed 与 Mock fixture 逐字一致（同一 fixture 源）。
- 其余 config DB 槽（workspace/stageWorkflow/executionPolicy/messageBus/todo/cronTasks/providerModelSettings/agentCatalog/skillLibrary/mcpHub/mcpServer/memoryOrganizer/cronRuns）：真实侧为 config DB 惰性 seed（fixture 镜像），Mock 侧为内存 fixture；首次读 seed 值一致。

### 3.4 错误码/边界差异

- 错误码：全部槽统一 `AppError` 码（VALIDATION/NOT_FOUND/CONFLICT/PERMISSION_DENIED/IO/UNSUPPORTED/NETWORK/IPC/UNKNOWN），Rust `CommandError` 归一；已对齐的校验消息逐字镜像 Mock（history search、memory、system tools、terminal/tunnel、pipeline lifecycle 等）。
- `chatToolApproval`/`chatStreaming`：真实侧 secret redaction（API key/header/body/chunk 绝不出现于 tracing/error/event）；Mock 无此路径。
- `chatTranscript` 损坏段：真实侧 corrupt `messages_json` → `UNKNOWN_ERROR`（serde 细节丢弃）；Mock 内存数据无损坏概念。
- `memoryMutation` 损坏 body 文件：真实侧有 repair/恢复路径（Task 3.1.1）；Mock 无。
- 平台差异：`workspace_path_key` 归一化（Windows 大小写/分隔符共享同一行），Mock 按原始字符串 key——语义一致（4.2.1/6.2.1/9.1.1/9.2.1 同款说明）。

## 4. 默认数据源与独立回退配置（R2/R3）

### 4.1 默认策略（`createDefaultRuntimeConfig`）

- 36 个 feature 键 + `platform` 全部默认跟随 `effectiveSource`：Tauri 桌面环境 = `'tauri'`，浏览器 = `'mock'`。
- `capability` 无 feature 键，composition 固定 `MockCapabilityService`（Retained frontend）。
- `chatToolApproval`/`gitReview` 无独立键，分别跟随 `chatStreaming`/`scm`（按现状，matrix 状态如实标注）。
- 单键覆盖：`RuntimeConfigOverrides.features` 支持任一键独立覆盖；未覆盖键走集中默认。`platform` 可独立覆盖。
- 浏览器回退：`resolveEffectiveDataSource('tauri')` 在 `isTauriAvailable()===false` 时返回 `'mock'`，浏览器永不构造 Tauri adapter（config 仍如实记录请求值）。

### 4.2 混源 fail-closed 边界

- `delegation` 与 `agentCatalog` 有效源不一致 → `SourceMismatchDelegationService`（固定 `VALIDATION_ERROR`，不拷贝状态）。
- `isChatRuntimeAvailable(config)`：真实消息写入（composer/streaming/queue）只在 conversationCatalog/chatTranscript/historySearch 全部解析为 Mock 共享聚合时可用；任一真实 → chat 读路由可用但 Mock mutation 禁用。
- Tauri queue 模式下 Mock `chatContext` 使用空快照源（不报告 sending/token）。
- `skillLibrary` 单独回退 Mock 而 `clawHub` 保持 Tauri：ClawHub 仍写真实 Skill library（8.4.1 验收的混源边界）。

### 4.3 逐键回退断言覆盖（R3，`createAppServices.test.ts`）

全部 36 个 feature 键 + `platform` 均有「单键回退 Mock、其余 Tauri」断言；其中 `gitReview` 随 `scm`、`chatToolApproval` 随 `chatStreaming` 一并断言。覆盖矩阵：

- 既有（26 键 + platform）：`health`、`workspace`、`pipeline`、`conversationCatalog`、`chatTranscript`、`historySearch`、`providerModelSettings`、`agentCatalog`、`delegation`、`platform`、`skillLibrary`、`messageBus`、`todo`、`stageWorkflow`、`executionPolicy`、`cronTasks`、`cronRuns`、`mcpHub`、`mcpServer`、`clawHub`、`terminal`、`backgroundJobs`、`tunnel`、`systemToolSettings`、`hooks`、`appSettings`、`appUpdates`。
- 本任务补齐（10 键）：`chatComposer`、`chatTurnQueue`、`chatStreaming`（含 `chatToolApproval`）、`chatContext`、`fileTree`、`workspaceDocument`、`scm`（含 `gitReview`）、`memoryBrowser`、`memoryMutation`、`memoryOrganizer`。
- 同步补齐「单键切 Tauri、其余 Mock」路由断言（10 键 + platform）。

`runtimeConfig.test.ts` 已覆盖默认策略（browser=mock / desktop=tauri）、逐键覆盖、`resolveEffectiveDataSource` 回退、`isChatRuntimeAvailable` 混源判定、`RUNTIME_FEATURE_KEYS` 与 `features` 键一致。

## 5. Composition Tests 证据（R2）

| 测试 | 断言 |
|---|---|
| `should create mock services when dataSource is mock` | 全 Mock 组合（含 `capability` Mock、共享 store 实例关系） |
| `should create tauri services when dataSource is tauri` | 全 Tauri 组合（`capability` 仍 Mock、`platform` Tauri） |
| `should support mixed service implementations` | 部分键 Tauri 混源 |
| `routes each feature key independently to Tauri while the others stay Mock`（+本任务新增补齐） | 36 键逐键 Tauri 路由 + 共享键跟随（`gitReview`/`chatToolApproval`）+ platform |
| `rolls back each single feature key to Mock while the others stay Tauri`（+本任务新增补齐） | 36 键逐键 Mock 回退 + 共享键跟随 |
| `falls back to Mock implementations when tauri is requested without a Tauri runtime` | 浏览器回退（isTauri=false） |
| `fails closed for both effective mixed-source Agent directions...` | delegation/agentCatalog 混源 fail-closed |
| `falls back each chat-history Tauri feature independently without a Tauri runtime` | chat-history 三键独立回退 |
| 共享 store/聚合测试（A05-A07、chat、memory、cron、mcp、skill、terminal、workspace files、git、system tools/hooks 等） | 每 composition 一个共享聚合、跨 composition 隔离、revision 独立 |

## 6. 结论

- 40 槽审计完成：36 键 IPC complete（desktop 默认 Tauri）、`capability` Retained（固定 Mock）、`platform` Retained platform adapter、`chatToolApproval` IPC partial（跟随 `chatStreaming`，按现状）。
- 默认数据源切换已与 gate 结果一致（无槽需要在 parity 前保持 mock-by-default）；无需修改 `runtimeConfig.ts`/`createAppServices.ts`/security policy。
- Mock 全部保留（浏览器测试替身 + 逐键回退），不提前删除。
- 新增逐键路由/回退测试补齐 R3；known differences 上文成文（R4）；BACKEND_ROADMAP 标记完成与"下一步"（R5）。
