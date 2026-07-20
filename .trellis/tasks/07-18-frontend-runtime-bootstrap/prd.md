# Runtime Bootstrap 配置单一真源

## Goal

集中管理 dev server host/port 和应用启动数据源配置，消除 `vite.config.ts`、`package.json` 中散落的 network-config-literal，使前端运行时配置只有一处真源。

## Scope Revision

2026-07-20，R01 被用户取消。`tauri.conf.json` 的现有 hardcoding baseline 归属恢复为 F05，其移除条件只依赖 Tauri 配置支持 typed runtime interpolation，不依赖任何远程功能任务。

## Requirements

- 在 `runtimeConfig.ts` 中新增 named constants：`DEV_SERVER_HOST`、`DEV_SERVER_PORT`、`DEV_SERVER_URL`。
- `vite.config.ts` 从 `runtimeConfig.ts` 导入 `DEV_SERVER_PORT` 而非硬编码 `1420`。
- `package.json` 的 dev 脚本不再嵌入 `0.0.0.0`；host 绑定通过 vite config 的 named constant 处理。
- `main.tsx` 的 `dataSource: 'mock'` 改为通过环境检测的 named constant 或 `createDefaultRuntimeConfig()` 无参调用。
- `tauri.conf.json` 的 `devUrl` 保持不变（Rust 侧配置，不属于前端范围）；其 baseline entry 保留，`ownerTask` 为 F05。
- 不修改 Rust 代码；不新增 IPC command。

## Acceptance Criteria

- [x] `runtimeConfig.ts` 导出 `DEV_SERVER_HOST`、`DEV_SERVER_PORT`、`DEV_SERVER_URL` named constants。
- [x] `vite.config.ts` 从 `runtimeConfig.ts` 导入 host/port 常量。
- [x] `package.json` dev 脚本不再包含 `0.0.0.0`。
- [x] `main.tsx` 不再 inline `dataSource: 'mock'`。
- [x] F05-owned `vite.config.ts` 和 `package.json` 的 2 条 baseline 移除，0 new，0 stale。
- [x] `tauri.conf.json` baseline entry 保留，当前 `ownerTask` 为 F05，且不依赖已取消的远程任务。
- [x] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。
- [x] 最终提交为 `refactor(frontend): centralize runtime bootstrap config`，并 ff-only 合入 `master`。

## Non-Goals

- F06 App Shell、导航和 feature slots 拆分。
- Rust 端 `tauri.conf.json` 的 `devUrl` 统一配置（留给 Rust bridge 任务）。
- 任何 Rust/SQLite 后端实现。
