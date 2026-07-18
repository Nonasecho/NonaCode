# Implement：Workspace API Adapter 化 (W01)

## Branch

`refactor/workspace-api-adapter`，从依赖任务（F02、F04、F06）合入后的最新 master `e6774e9` 创建。

## 前置依赖

- [x] F02 确定性 Mock scenario runtime — 已合入 `master`
- [x] F04 Directory/Confirm/Clipboard/System 平台端口 — 已合入 `master`
- [x] F06 App Shell、导航、feature slots 与错误/通知边界 — 已合入 `master`

## 已有基础设施（由 F01/F02/F04/F06 建立）

- `src/domain/workspace.ts` — Workspace、WorkspaceCatalog、WorkspaceKind、WorkspaceStatus 领域 DTO
- `src/contracts/WorkspaceService.ts` — list/add/remove/setActive/refresh 契约
- `src/services/MockWorkspaceService.ts` — Mock Adapter（scenario runtime 注入）
- `src/services/TauriWorkspaceService.ts` — Tauri Adapter（IPC + mapper）
- `src/adapters/tauri/ipc/workspace.ts` — transport-only IPC DTO
- `src/adapters/tauri/mappers/workspaceMapper.ts` — runtime validation mapper
- `src/mocks/fixtures/workspaceFixture.ts` — 初始 fixture
- `src/app/AppShell.tsx` — epoch guard、mutation guard、missing/default 规则

## Steps

- [x] 定义 Workspace contract 和领域 DTO（F01 已完成）
- [x] 实现 Tauri Workspace Adapter（F01 已完成）
- [x] 实现 Mock Workspace Adapter（F02 已完成）
- [x] 在 AppShell 中迁移 epoch/ref/mutation 控制（F06 已完成）
- [x] 删除 Workspace 展示组件中的直接 IPC（F01 已完成）
- [x] 丰富 Workspace fixture：Windows/POSIX 路径、history、missing 种类
- [x] 创建 `MockWorkspaceService.test.ts` 覆盖全部必测场景
- [x] 验证 `createWorkspaceFixture` 正确处理 Windows 路径分隔符

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
```

## Merge Gate

分支内完成所有修复；压缩为一个提交后 fast-forward 合入 master。

## Verification Record

| Gate | Result |
|---|---|
| `pnpm check:hardcoding` | ✅ 7 baselined finding(s), 0 new, 0 stale |
| `pnpm test --run` | ✅ 15 files, 110 tests, all passed |
| `pnpm build` | ✅ tsc + vite build all green |
| `git diff --check` | ✅ exit 0 (only LF→CRLF warnings) |

### 测试覆盖

- `MockWorkspaceService.test.ts`：22 个测试，覆盖 list/added/remove/setActive/refresh 全操作 + 全部 7 个必测场景
- `MockServices.contract.test.ts`：更新 ID 索引以适应丰富后的 fixture（5 个初始 workspace）
- `workspaceMapper.test.ts`：已有 mapper 边界测试保持不变
- `TauriServices.test.ts`：已有 Tauri adapter 边界测试保持不变
