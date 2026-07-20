# Implement：Runtime Bootstrap 配置单一真源

## Branch

`refactor/frontend-runtime-bootstrap`

## Scope Revision

2026-07-20，R01 被用户取消；`tauri.conf.json` baseline 的当前 `ownerTask` 为 F05，移除条件不依赖远程功能。

## Steps

- [x] 从最新干净 `master` 创建功能分支，运行基线质量门。
- [x] 在 `runtimeConfig.ts` 新增 `DEV_SERVER_HOST`、`DEV_SERVER_PORT`、`DEV_SERVER_URL` named constants。
- [x] 修改 `vite.config.ts` 从 `runtimeConfig.ts` 导入 host/port 常量。
- [x] 修改 `package.json` dev 脚本移除 `0.0.0.0`。
- [x] 修改 `main.tsx` 使用 `createDefaultRuntimeConfig()` 无参调用。
- [x] 保留 `tauri.conf.json` baseline entry；范围修订后 `ownerTask` 为 F05。
- [x] 删除 F05-owned `vite.config.ts` 和 `package.json` baseline。
- [x] 添加 runtime bootstrap 测试（`describe('dev server constants')` 3 条）。
- [x] 运行 hardcoding、完整测试、构建和 diff 检查。
- [x] 压缩为单一提交并 ff-only 合入。

## Scope Guard

- 不修改 `src-tauri/` Rust 代码。
- 不实现 F06 App Shell。
- 不新增 IPC command。
- 不通过重新生成整份 baseline 转移其他 owner 的技术债务。

## Verification

- **Hardcoding guard**: `pnpm check:hardcoding` → 8 baselined findings, 0 new, 0 stale (F05-owned `vite.config.ts` 和 `package.json` 2 条已删除；范围修订后 `tauri.conf.json` 的 `ownerTask` 为 F05)。
- **Tests**: `pnpm test --run` → 13 files, 81 tests passed (新增 3 条 dev server constants 测试)。
- **Build**: `pnpm build` → check:hardcoding + `tsc --noEmit` + `tsc --noEmit -p tsconfig.node.json` + `vite build` 全部通过。
- **Diff check**: `git diff --check` → exit 0（仅 CRLF 警告，无 whitespace error）。

### tsconfig 变更说明

F05 需要让 `vite.config.ts` 从 `./src/app/runtimeConfig` 导入常量。`runtimeConfig.ts` 在 `tsconfig.json`（`include: ["src"]`）中，同时 `tsconfig.node.json` 有 `composite: true` 和 `tsconfig.json` 的 `references` 指向它。将 `runtimeConfig.ts` 加入 `tsconfig.node.json` include 会导致 TS6305（composite project 文件冲突）；不加则导致 TS6307（composite 要求列出所有文件）。

修复方案：从 `tsconfig.node.json` 移除 `composite: true`，从 `tsconfig.json` 移除 `references`。build 脚本使用独立的 `tsc --noEmit` 和 `tsc --noEmit -p tsconfig.node.json` 调用（非 `tsc --build`），project references 不参与实际构建流程，移除后不影响类型检查正确性。
