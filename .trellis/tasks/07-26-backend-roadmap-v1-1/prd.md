# 修订后端实现路线图

## Goal

将根目录 `BACKEND_ROADMAP.md` 重写为基于当前仓库事实、可验证且可按依赖执行的 v1.1。新版应让维护者能准确判断现有后端完成度、40 个应用服务槽的迁移状态、各阶段前置条件、交付门禁和估时口径，避免按错误目录、错误服务语义或倒置依赖开展实现。

## Background

- 当前基线为 `master` 分支提交 `b8f4143`，审查日期为 2026-07-26。
- `src/app/createAppServices.ts:99-140` 定义 40 个 `AppServices` 槽；`src/contracts/*.ts` 共有 40 个文件，其中 39 个 `*Service` 接口和 1 个 `PlatformPort`。
- 生产 `Mock*.ts` 服务文件为 35 个；多接口实现覆盖 40 个服务槽。原文“71 个 Mock 服务”没有稳定统计口径。
- 当前真实能力应表述为：Health、Workspace 完整走 Rust IPC；Pipeline 仅 ledger/create/query 部分走 Rust IPC；PlatformPort 是前端 Tauri plugin 适配器，不是自定义 Rust 服务。
- Rust 后端使用三个 SQLite 数据库：chat history、config、memory index；当前 migration 版本分别为 12、1、3。原路线图把数据库描述成待从零扩展的单一 schema。
- 现有 Mock store 的共享关系揭示了真实依赖：Provider 被 Chat/Agent/Workflow/Memory Organizer 共享，SkillLibrary 被 StageWorkflow/ClawHub 共享，CronRun 依赖 ConversationCatalog 和 ChatComposer，FileTree/WorkspaceDocument/Git 共享工作区文件状态。
- 当前 `pnpm build` 不执行 Rust 验证，仓库没有 CI workflow；Tauri transport 测试 mock `invoke`，不等同真实 IPC 集成测试。

## Requirements

### R1. Accurate Current-State Baseline

- 将“4 个 Tauri 后端服务”改为分层成熟度口径：完整 IPC、部分 IPC、平台适配器、Mock-only。
- 明确 40 个 contract 文件、40 个 AppServices 槽、35 个生产 Mock 服务类的统计口径。
- 描述当前 14 个已注册 Rust commands 和三个 SQLite 数据库，不得把已有 migrations/store 当作空白基础设施。
- 标明 Pipeline lifecycle/execution 尚未实现，MemoryStore 目前仅包含路径与 limits。

### R2. Complete Service Disposition Matrix

- 40 个 AppServices 槽必须各出现一次，列出 contract、当前生产实现、Rust IPC 状态、成熟度、目标归属和目标阶段。
- `CapabilityService`、`PlatformPort`、`AppUpdateService` 等不应默认等同 Rust 后端服务；需明确前端保留、平台插件或拆分边界。
- 补入原路线图遗漏的 `ClawHubService` 和 `MemoryOrganizerService`。
- 删除不存在的 `AgentSettingsService` 目标，将其正确映射到 `AgentCatalogService` 与 `DelegationService`。

### R3. Contract-Accurate Scope

- 每个服务任务以现有 contract 方法为范围基线，不得把未定义能力写成已承诺交付。
- 修正 ConversationCatalog 遗漏 `select`、GitReview 被误写成 PR、McpHub 被误写成工具调用分发、Hook 被误写成运行时注册执行、StageWorkflow 被误写成执行引擎、WorkspaceDocument 被误写成索引搜索、MessageBus 被误写成订阅总线、AppUpdate 被误写成安装等问题。
- 对确实需要新增 contract 的未来能力，必须标为 deferred/contract change，而不是混入当前迁移任务。

### R4. Executable Dependency Order

- 采用前置门禁加纵向能力阶段，而不是按 UI 菜单或原有编号机械排序。
- 所有任务只能依赖同阶段更早任务或更早阶段；不得依赖未来阶段。
- 显式表达 Provider、SkillLibrary、Conversation/Transcript、Workspace path safety、ExecutionPolicy、Job/Event runtime 等共享根依赖。
- 合并共享底层的实现群组，同时保持 contract command surface 独立；复杂混合职责必须拆分。

### R5. Foundation and Delivery Gates

- 首阶段必须覆盖：统一 IPC DTO/casing、结构化错误、输入验证、最小 Tauri capability/CSP 决策、密钥存储策略、路径安全、migration 备份恢复、并发/取消/关停、可观测性和 feature-level rollout。
- 每个后端任务的 Definition of Done 必须包含 Rust store/command 测试、TS IPC mapper/adapter 测试、composition wiring、Mock parity/fallback 决策和文档更新。
- 明确本地验证与 CI 应分别执行前端测试/构建和 Rust fmt/clippy/test；Tauri IPC 与打包 smoke test 单列。
- Mock 不得在单个 Tauri adapter 完成后立即删除；只有 contract parity、浏览器测试替身和回退策略均解决后才能清理。

### R6. Data Ownership and Migration Safety

- 明确 chat-history、config、memory-index 三库的 bounded-context 归属。
- 新 migration 采用 additive-first；当前没有 down migration，因此 rollback 定义为发布前备份、兼容读取和恢复步骤，而不是虚构 schema downgrade。
- 涉及旧数据的任务必须包含旧版本 fixture 到 latest 的升级测试。

### R7. Consistent Estimates and Maintenance Metadata

- 估时采用复杂度分档和区间，不伪造单点精度；所有阶段汇总必须能由任务区间机械求和。
- 总估时必须与阶段表一致，并单独标出风险缓冲，不混入基础合计。
- 更新为 v1.1、最后更新 2026-07-26，链接使用 Tauri v2 文档。
- 不使用 `✅` 表示尚未完成的未来目标；任务状态使用明确枚举或复选框。

## Out of Scope

- 不实现任何 Rust command、数据库 migration、Tauri adapter、CI workflow 或安全配置。
- 不修改现有 TypeScript/Rust contracts 与运行时行为。
- 不删除 Mock 服务，不新增依赖，不执行后端迁移任务。
- 不在本任务内建立完整 backend Trellis spec；新版路线图应把它列为 Phase 0 交付物。
- 不承诺 PR 托管平台、远程 telemetry 或多平台签名发布等尚无 contract 的产品能力。

## Acceptance Criteria

- [ ] `BACKEND_ROADMAP.md` 标记为 v1.1，并记录基线提交、审查日期和统计口径。
- [ ] 当前状态准确表述为 2 个完整 Rust IPC 服务、1 个部分 Rust IPC 服务、1 个非 Rust 平台适配器和 36 个 Mock-only 槽。
- [ ] 服务矩阵恰好覆盖 40 个 AppServices 槽，名称与 `createAppServices.ts` 一致且无重复。
- [ ] `ClawHubService`、`MemoryOrganizerService`、`CapabilityService` 有明确处置；不存在的 `AgentSettingsService` 不再作为 contract 任务。
- [ ] 数据章节准确记录三库、当前 migration 版本和已有 schema 能力。
- [ ] 所有阶段依赖均指向同阶段更早任务或更早阶段，CronRun、StageWorkflow、MCP、Chat、Memory Organizer 等已知倒置依赖被修正。
- [ ] 安全、IPC、迁移、错误、并发/生命周期、可观测性、feature rollout、CI/测试均成为明确门禁或任务，不再只列为技术债。
- [ ] 服务任务语义与当前 contract 方法一致；超出 contract 的未来能力被明确标记为 deferred。
- [ ] 每个任务使用统一模板：目标、范围/方法、交付物、依赖、验收、估时。
- [ ] 阶段与总估时算术一致，风险缓冲单列；不再出现 `112-120` 与阶段合计不一致。
- [ ] Tauri 参考资料指向 v2；文档不再用完成图标标记未来计划。
- [ ] 文档修改通过 `git diff --check`、结构/计数脚本和人工交叉核验。

## Blocking Open Questions

无。用户已要求根据完整审查结果修订文档；本任务按“完整重写、保留文件名、只改文档”的推荐范围规划。
