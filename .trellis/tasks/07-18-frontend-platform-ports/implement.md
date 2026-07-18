# Implement：Directory/Confirm/Clipboard/System 平台端口

## Branch

`refactor/frontend-platform-ports`

## Steps

- [x] 从最新干净 `master` 创建功能分支，运行基线质量门。
- [x] 新增 `src/contracts/PlatformPort.ts` 接口。
- [x] 新增 `src/services/TauriPlatformPort.ts` 实现。
- [x] 新增 `src/services/MockPlatformPort.ts` 实现。
- [x] 修改 `runtimeConfig.ts` 增加 platform 数据源。
- [x] 修改 `createAppServices` 注入 PlatformPort。
- [x] 修改 `App.tsx` 使用注入的 port 替代直接 import/call。
- [x] 删除 F04-owned 2 条 hardcoding baseline。
- [x] 添加 platform port 测试。
- [x] 运行 hardcoding、完整测试、构建和 diff 检查。
- [x] 压缩为单一提交并 ff-only 合入。

## Scope Guard

- 不修改 `src-tauri/`。
- 不实现 F05 runtime bootstrap、F06 App Shell。
- 不新增 IPC command。
- 不通过重新生成整份 baseline 转移其他 owner 的技术债务。

## Verification

- `pnpm check:hardcoding`: 10 findings baselined, 0 new, 0 stale（从 12 降为 10，F04-owned 2 条已移除）。
- `pnpm test --run`: 13 files / 80 tests passed。
- `pnpm build`: passed。
- `git diff --check`: 无空白错误。
- App.tsx 不再 import `@tauri-apps/plugin-dialog`。
- App.tsx 不再直接调用 `window.confirm`。
- 其他 owner baseline fingerprint 保持不变。
