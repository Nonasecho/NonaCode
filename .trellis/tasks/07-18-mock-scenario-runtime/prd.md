# 确定性 Mock Scenario Runtime

## Goal

建立可注入 clock、ID、delay、error injection、event log 和 fixture registry 的确定性 Mock scenario runtime，替换 Mock 服务中所有裸 `setTimeout`、`Date.now`、`new Date` 和 inline business object，使 Mock 行为完全可复现。

## Required Capabilities

- **Fixed clock**：`now()` 返回确定的时间戳，`isoNow()` 返回 ISO 字符串；不直接调用 `Date.now()` 或 `new Date()`。
- **Seeded ID**：`nextId(prefix)` 生成确定的前缀+序号 ID，不依赖 `Date.now()`。
- **Controlled delay**：`delay(ms)` 返回 Promise，不直接使用裸 `setTimeout`。
- **Error injection**：`injectError(operation, error)` 和 `maybeThrow(operation)` 支持按操作注入错误。
- **Reset**：`reset()` 将 clock、ID 计数器、error map 和 event log 恢复到初始状态。
- **Step**：`step(ms)` 推进虚拟时钟。
- **Late result**：通过 `delay` + `step` 组合支持迟到结果。
- **Event log**：`logEvent(event)` 记录操作序列，`getEvents()` 返回只读副本。
- **Fixture registry**：typed fixture 集中存放于 `src/mocks/fixtures/**`；Mock adapter 不再 inline 构造 business object。

## Constraints

- Mock Service 不得直接使用 `Date.now()`、`new Date()`、`Math.random()` 或裸 `setTimeout()`。
- Mock Service 不得 inline 构造 business object（health fixture、pipeline fixture 等）；必须从 fixture registry 加载。
- `createAppServices` 在 `dataSource: 'mock'` 时创建共享 `ScenarioRuntime` 实例并注入各 Mock Service。
- 测试可直接创建独立 `ScenarioRuntime` 实例验证确定性行为。
- 不修改 Rust 后端；不新增 IPC command；不实现 F03 catalog、W01/A01 场景能力。
- `src/mocks/fixtures/**` 是 typed deterministic 静态数据，被 hardcoding guard 允许。

## Acceptance Criteria

- [ ] `ScenarioRuntime` 类提供上述 9 项能力并有完整测试。
- [ ] `src/mocks/fixtures/` 包含 Health、Workspace、Pipeline 的 typed domain fixture。
- [ ] `MockHealthService`、`MockWorkspaceService`、`MockPipelineService` 全部通过注入的 `ScenarioRuntime` 获取时间、ID、delay 和 fixture。
- [ ] Mock Service 中不再有 `Date.now()`、`new Date()`、`Math.random()` 或裸 `setTimeout()`。
- [ ] Mock Service 中不再有 inline business object（fixture 从 registry 加载）。
- [ ] `createAppServices` 在 mock 模式下创建共享 runtime 并注入。
- [ ] `pnpm check:hardcoding` 显示 F02-owned 15 条 baseline 全部移除，0 new，0 stale。
- [ ] `pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。
- [ ] 最终提交为 `feat(frontend): add deterministic mock scenario runtime`，并 ff-only 合入 `master`。

## Non-Goals

- F03 typed capability catalog。
- F04 platform ports。
- W01 Workspace 场景能力（竞态、迟到结果的真实业务逻辑）。
- A01 Pipeline 命令、状态机或 Stage domain。
- 任何 Rust/SQLite 后端实现。
