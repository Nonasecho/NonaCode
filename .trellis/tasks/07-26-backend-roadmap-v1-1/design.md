# BACKEND_ROADMAP.md v1.1 Design

## Overview

本任务只重写 `BACKEND_ROADMAP.md`，但文档结构必须能约束后续跨前端 contract、Tauri IPC、Rust service 和 SQLite migration 的实现。设计以当前仓库为事实源，不新增产品能力。

## Sources of Truth

按以下优先级解决冲突：

1. `src/app/createAppServices.ts`：应用实际依赖槽和共享实例关系。
2. `src/contracts/*.ts`：服务方法与当前产品能力边界。
3. `src/services/Tauri*.ts` 与 `src-tauri/src/lib.rs`：真实生产适配和 IPC 注册状态。
4. `src-tauri/src/db/connection.rs`、`db/migrations/`、Rust stores：数据所有权和持久化成熟度。
5. `package.json`、Tauri config/capabilities、测试与 Trellis specs：交付和安全门禁。

Mock 能力用于发现共享状态和依赖，不作为“真实后端已完成”的证据。

## Document Structure

v1.1 使用以下固定结构：

1. 文档元数据、目的和事实基线。
2. 成熟度定义与准确的当前状态摘要。
3. 三库数据所有权和已有 migration 基线。
4. 40 槽服务处置矩阵。
5. 全局 Definition of Done 与安全/迁移/IPC/测试门禁。
6. 依赖原则和阶段拓扑。
7. 分阶段任务清单。
8. 估时方法、阶段汇总、关键里程碑。
9. deferred scope、Mock 清理条件和维护规则。
10. Tauri v2 与 Rust 依赖参考资料。

## Maturity Model

- `IPC complete`：contract 的当前方法均有 Tauri adapter、registered Rust command/store 和边界测试。
- `IPC partial`：只有 contract 子集可用，capability 或方法明确 unavailable/unsupported。
- `Platform adapter`：使用官方 Tauri plugin/browser platform API，不属于自定义 Rust command。
- `Mock-only`：Tauri 默认组合仍实例化 Mock，未接真实后端。
- `Frontend retained`：职责属于 UI catalog/composition，不计划整体迁入 Rust。
- `Split required`：contract 混合持久化、运行时、平台或 UI follow 职责，实施前需明确边界。

## Service Matrix Design

矩阵按 `AppServices` 顺序列出 40 行，列为：

`Slot | Contract | Current production source | Maturity | Target disposition | Target phase`

当前汇总必须固定为：

- IPC complete：2（Health、Workspace）
- IPC partial：1（Pipeline）
- Platform adapter：1（PlatformPort）
- Mock-only：36

`CapabilityService` 默认标为 frontend retained/split，因为其 catalog 含 `LucideIcon` 等 UI 类型；recent threads 等动态数据未来可从独立后端服务投影。`AppUpdateService` 标为 platform plugin candidate，而不是自定义 Rust service 必选项。

## Data Ownership

- `chat-history.sqlite3`：conversation、transcript segments、history FTS、subagent、pipeline ledger、workspace cwd key。
- `config.sqlite3`：workspace catalog，以及未来 app/provider/agent/workflow/policy/tool/hook/cron 配置类数据。
- `memory/memory-index.sqlite3`：memory metadata 和 FTS；正文文件仍位于 memory directory，路线图必须说明文件与索引的一致性。

跨库操作不得假装具备单事务原子性。需要通过幂等命令、补偿/恢复和明确的写入所有者设计。

## Phase Topology

### Phase 0: Backend Readiness

统一 DTO/casing、CommandError、输入验证、capability/CSP、secret storage、path safety、migration recovery、job/event/cancellation、tracing、feature flags、backend spec 和 CI gate。

### Phase 1: Chat History Core

ConversationCatalog、Transcript、HistorySearch 共用既有 chat schema，先完成 store，再完成 IPC/adapter rollout。

### Phase 2: Provider, Agent and Skill Foundations

Provider/credential 先行；AgentCatalog+Delegation 共用 aggregate；SkillLibrary 分 read/enablement、import、authoring 子任务。

### Phase 3: Memory Vertical

Browser+Mutation 共享 memory store/index；Organizer 后置 Provider 与 memory CRUD。

### Phase 4: Workspace Files and Git

先路径/权限基础，再 FileTree+WorkspaceDocument，随后 SCM，再 GitReview。GitReview 仅覆盖当前本地 contract，不宣称 PR 平台能力。

### Phase 5: Chat Runtime

Composer 后置 transcript/provider；Queue 后置 provider；Streaming+ToolApproval 合并一个 runtime；Context 后置 transcript/queue。

### Phase 6: Workflow and Execution Coordination

StageWorkflow 后置 Provider+Skill；ExecutionPolicy/MessageBus/Todo 使用共享协调基础但保留独立 contract；补齐 Pipeline lifecycle。

### Phase 7: Automation

CronTask 先行；CronRun execution/retry 与 chat handoff 拆分，handoff 后置 Conversation+Composer。

### Phase 8: MCP and Hubs

McpHub catalog/install 先于依赖其 installed sources 的 McpServer；ClawHub 后置 SkillLibrary。外部进程/网络必须通过 Phase 0 门禁。

### Phase 9: Terminal and System Tools

Terminal+BackgroundJobs 共享 process supervisor；SystemToolSettings+Hook 共享 config aggregate；真实执行后置 ExecutionPolicy。

### Phase 10: App Integration and Cleanup

AppSettings、AppUpdate platform integration、Capability split decision、Mock parity audit、默认数据源切换、release smoke 和清理。

## Task Template

每个任务必须包含：

- Goal：可观察结果。
- Contract scope：当前 methods/capabilities；没有 contract 的能力不得暗示已包含。
- Deliverables：Rust store/commands/state、migration、TS IPC DTO/mapper/Tauri service、composition wiring、tests。
- Dependencies：明确 task IDs，只能向前引用。
- Acceptance：contract parity、invalid/stale/concurrent cases、migration/rollback 和 rollout checks。
- Estimate：使用复杂度区间。

## Estimate Model

- S：2-4 人日，已有 schema 的只读或不超过 3 个简单方法。
- M：4-8 人日，标准 store+command+mapper，4-8 个方法或一组 CRUD。
- L：8-15 人日，共享状态、streaming、进程、跨服务 handoff 或复杂 migration。
- XL：10-20 人日，外部执行/网络/多平台集成；必须先做 capability-limited MVP。

阶段汇总由任务最小/最大值直接相加。风险缓冲单列为基础总量的 20%-30%，不得通过扩大无法解释的总区间隐藏。

## Compatibility and Rollout

- 保留 Mock 作为浏览器测试替身和按 feature 回退，直到 parity audit 通过。
- 每个 Tauri service 独立 feature flag rollout；不得用全局 `dataSource` 假设所有服务已真实化。
- migration 采用 additive-first；旧数据库升级测试先于默认切换。
- 当前无 down migration，rollback 是备份/恢复和旧版本兼容策略，不承诺自动降级。

## Risks

- 40 行矩阵和阶段任务可能重复表达同一能力：矩阵只记录 disposition，任务章节记录实施细节。
- 估时容易再次失真：实施时每个 Trellis 子任务需重新估算，路线图只提供组合级容量范围。
- 某些现有 contracts 混合职责：路线图标记 split required，但本任务不修改 contract。
- 后端 spec 当前缺失：Phase 0 必须创建，本文不能替代编码规范。

## Rollback

本任务只修改 Markdown 与 Trellis 规划文件。若 v1.1 信息丢失或计数不一致，回滚 `BACKEND_ROADMAP.md` 的单文件修改即可；不涉及运行时或用户数据。
