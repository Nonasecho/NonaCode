# App Settings Vertical Slice (Task 10.1.1)

## Goal

持久化应用设置 aggregate,把 `appSettings` 槽从 Mock-only 换成真实 Tauri 后端。契约 `loadSettings` / `mutateSettings`。

## Requirements

- **R1**: config DB 持久化(新 migration 021): application scope 单例(revision + theme/language/general 三态 JSON);惰性 seed 与 Mock fixture 逐一致;defaults(theme=system、effectiveTheme 解析、language=zh-CN、general 三布尔)。
- **R2**: 状态机与 domain `src/domain/appSettings.ts`(382 行,完整阅读)逐一致: 5 个 mutation action(set-theme/set-language/set-restore-last-session/set-desktop-notifications/set-confirm-before-quit)、revision 乐观锁、no-op 语义、bounds(全部,UTF-16)。
- **R3**: unknown/new fields compatibility: 未知字段/未来新字段的兼容策略与 domain 校验一致(fail-closed 或忽略,按 domain validator 语义)。
- **R4**: shared AppUpdate settings: store 形态为 10.2.1 的 appUpdates 槽预留(共享 store 结构,与 Mock 的共享方式一致)。
- **R5**: 命令 app_settings_load/mutate_settings(2 命令)+ IPC DTO + mapper(runtime 校验)+ TauriAppSettingsService;feature key `appSettings` 路由;Mock fallback 保留;capabilities 域扩宽(theme/language/general/about 真实变体,照 9.1.1 模式)。
- **R6**: 升级 fixture;文档与 Roadmap 更新(10.1.1 已完成;矩阵 appSettings → 如实;"下一步" → 10.2.1);design/implement 补齐。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 10.1.1 标记完成,服务矩阵 `appSettings` 行如实更新

## 不在范围

- app update 平台集成(10.2.1)、capability/platform 决策(10.3.1)
