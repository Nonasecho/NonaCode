# 实施计划：Task 10.1.1 App Settings Vertical Slice

## Steps

- [x] 1. 冻结契约方法 + 验收示例（`src/contracts/AppSettingsService.ts`：`loadSettings`/`mutateSettings`；domain `src/domain/appSettings.ts` 382 行完整阅读：5 个 mutation action、revision 乐观锁、no-op=bump 语义、UTF-16 bounds）。
- [x] 2. 分配 migration 编号 021（`db/migrations/mod.rs` 下一空闲），新增 `021_app_settings.sql`（settings + 预留 updates 双 JSON 块单例行），注册迁移并更新 config 版本断言 20→21（schema/v1/v2 fixture 测试）+ `app_settings_state` 约束断言；recovery.rs LATEST config 21。
- [x] 3. `services/app_settings/store.rs`：DTO（camelCase）、5 个 mutation action、revision 乐观锁、UTF-16 bounds、capabilities 常量投影、unknown 字段兼容（忽略顶层 / fail-closed capability 键 / 未知 action 拒绝）、预留 updates 块惰性 seed 且 settings mutation 不覆盖 updates 块；单测覆盖 happy path、5 action、stale/非法输入原子拒绝、unknown 字段、重启恢复、UTF-16 bounds、malformed 持久化 fail-closed、wire camelCase。
- [x] 4. `commands/app_settings.rs`（`app_settings_load`/`mutate_settings`）+ `commands/mod.rs` + `services/mod.rs` + `lib.rs`（AppState 字段、构造、`generate_handler!` 注册）。
- [x] 5. TS wire DTO（`ipc/appSettings.ts`）+ mapper（`unknown` 边界、capability 精确键集 + 双变体）+ mapper tests（valid/detached、malformed scalar/enum/capability/nested、capability 未知键、theme 投影违例）。
- [x] 6. `TauriAppSettingsService`（closed DTO 投影 + `AppError.fromUnknown`）+ transport tests（命令名/参数、5 action 投影、secret/sourceText 不跨 IPC、structured/legacy/mapper 失败归一、mapper 输出非 raw DTO）。
- [x] 7. feature key `appSettings`：`runtimeConfig.ts`（RUNTIME_FEATURE_KEYS + features 类型 + 默认构造）、`createAppServices.ts` 逐键路由（Mock fallback 保留、appUpdates 仍 Mock）、`security-capability-policy.json`（feature key + `TauriAppSettingsService` import）、security gate fixture 同步；`runtimeConfig.test.ts`/`createAppServices.test.ts`（desktop 全 Tauri、浏览器回退、逐键路由、单键 rollback、App.test/AppShell.test 补键）。
- [x] 8. `AppSettingsView.tsx` capability 驱动文案（persisted=config 时 language/general/about 文案切换，照 9.1.1/9.3.1 模式）+ view tests（Mock 与 persisted 两态）。
- [x] 9. 文档：`BACKEND_ROADMAP.md`（10.1.1 完成、矩阵 appSettings→IPC complete、下一步→10.2.1、命令数 146、config 版本 21、Mock-only 槽如实）、`.trellis/spec/backend/migration-recovery.md` config 版本 21、design.md/implement.md 补齐。
- [x] 10. 全量门禁：`cargo fmt`/`clippy -D warnings`/`cargo test`、`pnpm tsc`/`vitest`/`pnpm build`（含 check:security）、`node .trellis/scripts/verify_contracts.mjs`、`node .trellis/scripts/verify_backend_roadmap.mjs`、`git diff --check`。
