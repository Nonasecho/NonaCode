# Implement：确定性 Mock Scenario Runtime

## Branch

`feat/mock-scenario-runtime`

## Steps

- [x] 从最新干净 `master` 创建功能分支，运行基线质量门。
- [x] 新增 `src/mocks/scenarioRuntime.ts`，实现 clock、ID、delay、error injection、reset、step、event log。
- [x] 新增 `src/mocks/fixtures/` 下的 Health、Workspace、Pipeline typed domain fixture。
- [x] 修改 `MockHealthService`、`MockWorkspaceService`、`MockPipelineService` 注入 `ScenarioRuntime`。
- [x] 修改 `createAppServices` 在 mock 模式下创建共享 runtime 并注入。
- [x] 删除 F02-owned hardcoding baseline（15 条 nondeterministic + 7 条 business-object-in-mock）。
- [x] 添加 scenario runtime 单元测试和 Mock service 迁移回归测试。
- [x] 运行 hardcoding、完整测试、构建和 diff 检查。
- [x] 压缩为单一提交并 ff-only 合入。

## Scope Guard

- 不修改 `src-tauri/`。
- 不实现 F03 catalog、F04 platform ports、W01/A01 场景能力。
- 不新增 IPC command。
- 不通过重新生成整份 baseline 转移其他 owner 的技术债务。

## Verification

- `pnpm check:hardcoding`: 25 findings baselined, 0 new, 0 stale（从 47 降为 25，F02-owned 22 条已移除）。
- `pnpm test --run`: 12 files / 71 tests passed。
- `pnpm build`: passed。
- `git diff --check`: 无空白错误。
- Mock 服务中不再有 `Date.now()`、`new Date()`、`Math.random()` 或裸 `setTimeout()`。
- Mock 服务中不再有 inline business object（fixture 从 registry 加载）。
- 其他 owner baseline fingerprint 保持不变。
