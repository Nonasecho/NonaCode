# Directory/Confirm/Clipboard/System 平台端口

## Goal

将 App.tsx 中直接 import `@tauri-apps/plugin-dialog` 和调用 `window.confirm` 的平台交互提取为注入式 platform port 接口，阻止 UI 组件直接依赖 Tauri API 或浏览器全局对象。

## Requirements

- 新增 `src/contracts/PlatformPort.ts`，定义 `DirectoryPort`（目录选择对话框）和 `ConfirmPort`（确认对话框）接口。
- 新增 `src/services/TauriPlatformPort.ts`，使用 `@tauri-apps/plugin-dialog` 实现 Tauri 桌面平台端口。
- 新增 `src/services/MockPlatformPort.ts`，提供浏览器 fallback 实现。
- `RuntimeConfig` 增加 `platform` 数据源字段。
- `createAppServices` 根据 platform 数据源注入对应的 `PlatformPort` 实例。
- `App.tsx` 删除 `import { open } from '@tauri-apps/plugin-dialog'`，改为通过注入的 `DirectoryPort` 选择目录。
- `App.tsx` 删除 `window.confirm(...)` 调用，改为通过注入的 `ConfirmPort` 确认操作。
- 不修改 Rust 后端；不新增 IPC command；不实现 F05/F06 范围。

## Acceptance Criteria

- [ ] `PlatformPort` 合约定义 `DirectoryPort.pickDirectory()` 和 `ConfirmPort.confirm(message)` 接口。
- [ ] `TauriPlatformPort` 在 `src/services/` 中封装 Tauri dialog API。
- [ ] `MockPlatformPort` 提供浏览器 fallback（可被测试 mock 覆盖）。
- [ ] `App.tsx` 不再 import `@tauri-apps/plugin-dialog`。
- [ ] `App.tsx` 不再直接调用 `window.confirm`。
- [ ] F04-owned 2 条 hardcoding baseline 全部移除，0 new，0 stale。
- [ ] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。
- [ ] 最终提交为 `refactor(frontend): isolate platform interaction ports`，并 ff-only 合入 `master`。

## Non-Goals

- F05 runtime bootstrap 配置单一真源。
- F06 App Shell、导航和 feature slots 拆分。
- Clipboard 或 System info 端口（后续任务按需添加）。
- 任何 Rust/SQLite 后端实现。
