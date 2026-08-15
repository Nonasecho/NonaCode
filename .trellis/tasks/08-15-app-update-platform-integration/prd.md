# App Update Platform Integration (Task 10.2.1)

## Goal

在 Tauri updater plugin 与 custom Rust IPC 之间作出并实施最小、安全的选择,把 `appUpdates` 槽从 Mock-only 换成真实后端。契约 `loadUpdate` / `checkForUpdates` / `downloadUpdate`。基于 10.1.1 预留的 updates 块(config 021)。

## Requirements

- **R1**: 决策记录(decision record): Tauri updater plugin vs custom Rust IPC 的选型理由(安全、依赖、签名/完整性校验、平台现实),写入 design.md 与 Roadmap;实施选定的最小方案。
- **R2**: 状态机与 domain `src/domain/appSettings.ts` 的 AppUpdate 类型逐一致: 状态 up-to-date/available/ready、check/download 语义、expectedRevision 乐观锁、release/checkedAt/downloadedAt/progress、bounds(全部,UTF-16)。
- **R3**: 版本比较(语义化或 domain 规则)、channel/settings 联动(10.1.1 的 channel 字段)、下载状态推进、签名失败/完整性校验失败的 typed error 与恢复语义,有测试覆盖。
- **R4**: 无 install contract 的边界: 契约只有 load/check/download,不新增 install;ready 状态的发布恢复说明(文档)清晰。
- **R5**: 命令(app_update_load/check_for_updates/download_update 3 命令)+ IPC DTO + mapper(runtime 校验)+ TauriAppUpdateService;feature key `appUpdates` 路由;Mock fallback 保留;capabilities 域扩宽(check/download 真实变体,照 9.1.1 模式);共享 10.1.1 的 AppSettingsStore(updates 块)。
- **R6**: 文档与 Roadmap 更新(10.2.1 已完成;矩阵 appUpdates → 如实;"下一步" → 10.3.1);design/implement 补齐;升级 fixture 若 schema 变化。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 10.2.1 标记完成,服务矩阵 `appUpdates` 行如实更新

## 不在范围

- install contract(契约无)、capability/platform 决策(10.3.1)
