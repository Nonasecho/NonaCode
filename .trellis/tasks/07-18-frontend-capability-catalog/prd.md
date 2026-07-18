# Typed Product Capability Catalogs

## Goal

将 App.tsx 中 inline 的快捷动作（quickActions）、工具动作（toolActions）和最近会话（recentThreads）集合提取为 typed capability catalog fixture，通过 service contract 加载，阻止业务数据散落在 UI 组件中。

## Requirements

- 新增 `src/domain/capability.ts`，定义 QuickAction、ToolAction 和 RecentThread 的 domain 类型。
- 新增 `src/contracts/CapabilityService.ts`，定义 `CapabilityService` 接口。
- 新增 `src/mocks/fixtures/capabilityFixtures.ts`，集中存放 typed catalog fixture。
- 新增 `src/services/MockCapabilityService.ts`，通过注入的 ScenarioRuntime 从 fixture 加载 catalog。
- `createAppServices` 在 mock 模式下创建 `CapabilityService` 实例。
- `App.tsx` 删除 inline `quickActions`、`toolActions`、`recentThreads` 定义，改为从 `CapabilityService` 异步加载。
- 快捷动作的 prompt 字符串不再在 UI 中 inline 出现。
- 不修改 Rust 后端；不新增 IPC command；不实现 F04/F05/F06 范围。

## Acceptance Criteria

- [ ] `src/domain/capability.ts` 包含 QuickAction、ToolAction、RecentThread 和 CapabilityCatalog domain 类型。
- [ ] `src/contracts/CapabilityService.ts` 定义 `getQuickActions`、`getToolActions`、`getRecentThreads` 接口。
- [ ] `src/mocks/fixtures/capabilityFixtures.ts` 包含 typed fixture。
- [ ] `MockCapabilityService` 通过 ScenarioRuntime 加载 fixture。
- [ ] `App.tsx` 不再有 inline `quickActions`、`toolActions` 或 `recentThreads` 定义。
- [ ] `App.tsx` 的 action prompt 不再以字面值出现在 UI 代码中。
- [ ] F03-owned 13 条 hardcoding baseline 全部移除，0 new，0 stale。
- [ ] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。
- [ ] 最终提交为 `refactor(frontend): add typed product capability catalogs`，并 ff-only 合入 `master`。

## Non-Goals

- F04 platform ports。
- F05 runtime bootstrap 配置单一真源。
- F06 App Shell、导航和 feature slots 拆分。
- 任何 Rust/SQLite 后端实现。
