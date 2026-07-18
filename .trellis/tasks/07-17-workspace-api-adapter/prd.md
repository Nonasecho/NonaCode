# Workspace API Adapter 化 (W01)

## Goal

让 Workspace 页面只依赖 `WorkspaceService` 契约和 feature hook，所有 Tauri `invoke()`、payload 和错误映射集中在 Adapter 中。以确定性 Mock 场景验证 Windows/POSIX 路径、default/managed/history/missing、重复添加、取消选择、切换竞态、迟到结果和失败恢复。

## Scope

- `WorkspaceService` 契约与 `TauriWorkspaceService` Adapter。
- `MockWorkspaceService` 由 `ScenarioRuntime` 注入 clock、ID、delay、error。
- Workspace 领域 DTO（`Workspace`、`WorkspaceCatalog`、`WorkspaceKind`、`WorkspaceStatus`）。
- IPC DTO 与 mapper 边界（snake_case→camelCase、runtime validation）。
- Workspace fixture（default、managed、history、missing、Windows/POSIX 路径）。
- Workspace 侧栏组件与 AppShell 交互（epoch guard、mutation guard、missing/default 规则）。
- 不新增或扩展 Rust 后端能力；不调用不存在的命令。

## Acceptance Criteria

- [x] Workspace UI/Hook 不直接调用 `invoke()`。
- [x] Tauri Adapter 参数名和返回类型与 Rust command 一致。
- [x] 快速切换时迟到响应不会覆盖当前 workspace（epoch guard）。
- [x] 添加、移除、刷新失败保持已有有效选择（mutation guard + error recovery）。
- [x] MockWorkspaceService 覆盖全部必测场景。
- [x] Fixture 涵盖 Windows/POSIX 路径和 default/managed/history/missing 种类。
- [x] Mapper 测试通过（valid payload、enum rejection、missing fields）。
- [x] `pnpm check:hardcoding` 无新增违规。
- [x] `pnpm test --run` 全部通过。
- [x] `pnpm build` 全部通过。

## 必测场景

| 场景 | 验证点 |
|---|---|
| Windows/POSIX 路径 | `createWorkspaceFixture` 正确提取 Windows（`\`）和 POSIX（`/`）路径的末段名称 |
| default/managed/history/missing | Fixture 包含四种 kind/status 组合；`setActive` 拒绝 missing；`remove` 拒绝 default |
| 重复添加 | `add` 对已存在 path 抛 `VALIDATION_ERROR` |
| 取消选择 | Mock 平台端口返回 null 时 `add` 操作中止且不改变 catalog |
| 切换竞态 | 快速连续 `setActive` 后只有最后一次生效 |
| 迟到结果 | `delay` 返回前 epoch 已变时 `applyWorkspaceCatalog` 不应用过期结果 |
| 失败恢复 | `add`/`remove`/`refresh` 注入错误后已有 active workspace 不丢失 |

## Final Main Commit

`refactor(frontend): move workspace behind typed adapter`
