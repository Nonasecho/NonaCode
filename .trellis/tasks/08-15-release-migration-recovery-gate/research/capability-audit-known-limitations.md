# Capability Audit 与 Known Limitations（Task 10.5.1 R4）

执行日期：2026-08-15。全应用 capability 面终核 + known limitations 汇总。

## 1. Security Gate 终核

- `pnpm check:security` 真实仓库：exit 0、0 findings；`src/test/security-capability-gate.test.ts`
  25 个 fixture 全部按精确规则拒绝（wildcard / fs / shell / http permission 与 plugin /
  npm alias / object permission / remote URL / unreviewed capability field / CSP 与
  accepted-risk drift / runtime route / composition import / 非 Mock implementation）。
- 精确清单（`scripts/security-capability-policy.json`）：
  - capability：`default.json` → identifier `default`、window `main`、
    permissions 恰为 `core:default` + `dialog:allow-message` + `dialog:allow-open`。
  - 36 个 `runtimeFeatureKeys`（与 `RUNTIME_FEATURE_KEYS` 逐一致）。
  - 39 个 `compositionImports`（Tauri services + `TauriPlatformPort`）。
  - 6 个 service gates（fileTree/scm/terminal/tunnel/mcp/hook）全部 `enabled: false`，
    composition 解析到 policy 批准的 Mock 构造器；denial 测试在册。
- `WorkspacePathScope`（`security/path_scope.rs`）与 `safeErrorMessage`
  （`shared/safeErrorMessage.ts`）单元边界测试在册并通过。

## 2. 40 槽状态终核（与 BACKEND_ROADMAP §5 服务矩阵一致）

`verify_backend_roadmap.mjs` 从 `AppServices` 接口逐槽比对矩阵：40/40 一致、无重复。

| 状态 | 槽位 | 说明 |
|---|---|---|
| IPC complete（36 个独立 feature key） | health、workspace、pipeline、conversationCatalog、chatTranscript、historySearch、chatComposer、chatStreaming、chatTurnQueue、chatContext、fileTree、workspaceDocument、scm、providerModelSettings、agentCatalog、delegation、stageWorkflow、executionPolicy、messageBus、todo、skillLibrary、memoryBrowser、memoryMutation、memoryOrganizer、cronTasks、cronRuns、terminal、backgroundJobs、tunnel、mcpHub、mcpServer、clawHub、appSettings、appUpdates、systemToolSettings、hooks | 真实命令 + Tauri adapter + feature key + composition 选择 + 回退测试 + capability 投影 |
| IPC partial | chatToolApproval | adapter 已接入 getScopeState/follow/decide，完整 tool gate 留待后续；跟随 `chatStreaming` 键 |
| Retained（frontend 层） | capability | UI icon/catalog/fixture 投影，无后端数据/权限边界，无 feature key，固定 Mock |
| Retained platform adapter | platform | Tauri dialog plugin directory/confirm，`dialog:allow-open`+`dialog:allow-message` 精确授权 |

- 共享键语义：`chatToolApproval` → `chatStreaming`、`gitReview` → `scm`（无独立键，
  跟随主键路由/回退）。
- invoke handler 注册 155 个 commands（Health 1 / Workspace 5 / Pipeline 11 /
  Conversation 7 / Transcript 1 / History Search 2 / Keystore 2 / Provider 4 / Agent 3 /
  App Settings 2 / App Update 3 / Skill Library 8 / Stage Workflow 3 / Execution Policy 3 /
  Coordination 4 / Cron Task 6 / Cron Run 4 / Memory 6 / Organizer 10 / Workspace Files 7 /
  SCM/GitReview 5 / Composer 2 / Streaming+Tool Approval 6 / Turn Queue 8 / Context 3 /
  MCP Hub 3 / MCP Server 11 / ClawHub 4 / Terminal+Jobs 11 / Tunnel 4 / System Tools+Hooks 6）。
- 数据库版本终核：chat-history 18 / config 21 / memory-index 4（见
  `upgrade-recovery-results.md`）。

## 3. Known Limitations 汇总（跨任务已知限制）

- **真实执行面未开放**：terminal/backgroundJobs、tunnel、mcpHub/mcpServer、hooks/
  systemToolSettings 的 hostExecution / networkExposure / registration / toolExecution
  保持 disabled/simulated；六个 service gates `enabled: false`，需要 prerequisites +
  denial evidence + ExecutionPolicy 授权才能开启（security review 前置）。
- **appUpdates 是确定性模拟**：check/download 无网络发布端点、无真实下载、无签名/
  完整性校验、无 install contract；`currentVersion`/`latestVersion`/release 是 fixture
  （0.1.0/0.2.0），未接 cargo 包版本或真实发布源。UI 如实投影 check/download=simulated。
- **appSettings about 信息是 fixture**：productName/version/channel/build/license 未接
  cargo 包版本（10.5.1 未新增真实元数据接入——本任务无新功能）。
- **chatToolApproval 完整 tool gate 未落地**：当前 `getScopeState`/`followScope`/
  `decideToolCall` 返回合理空状态；矩阵保持 IPC partial。
- **capability 槽无 feature key**：composition 固定 Mock 投影；`getToolActions`/
  `getRecentThreads` 无 UI 消费方（保留契约完整性）。
- **跨库无 group 原子性**：chat/config/memory 三库独立迁移，跨库流程靠可重试 +
  补偿/repair checklist（见 upgrade-recovery-results.md R3）。
- **无 down migration**：rollback 指发布前备份、旧数据升级 fixture、兼容读取/feature
  fallback 与 fresh-target restore。
- **pipeline.execution 不实现执行引擎**：capability 保持 unavailable。

## 4. Accepted Risks 终审决定（SEC-CSP-NULL / SEC-CORE-DEFAULT）

- 现状：两条风险 ownerTask = Task 10.5.1（Task 0.8.1 于 2026-07-26 完成编译/自动化测试级
  验证后凭证据重新指派）；`csp: null` 与 `core:default` 保持显式 accepted。
- 本任务处置：无 packaged desktop runtime 环境（无安装包构建/启动验证链路），按
  `release-checklist.md` R5-2 记录可行等价证据（全量 build 产物检查 + 主要命令回归 +
  Rust 全 targets 编译）。**未达到移除条件**，两条风险保持 accepted，`removalCondition`
  不变：
  - SEC-CSP-NULL：打包后在 packaged runtime 对显式 development/production CSP 策略做
    smoke 并记录证据后移除或重新指派。
  - SEC-CORE-DEFAULT：盘点所需 core commands、打包更窄权限集、并以记录证据通过覆盖当前
    `tauri::generate_handler!` 清单的 packaged desktop smoke 后移除或重新指派。
- 结论：passing gate 只证明 reviewed-state 稳定，不声称任一条风险已修复；本决定与
  `scripts/security-capability-policy.json` 的记录保持一致，无需改动 policy。

## 5. 终审命令

`pnpm check:security`、`pnpm build`、`node .trellis/scripts/verify_contracts.mjs`、
`node .trellis/scripts/verify_backend_roadmap.mjs` 全绿；40 槽矩阵与 `AppServices`
接口逐槽一致。
