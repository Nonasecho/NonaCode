# System Tool Settings And Hooks (Task 9.3.1) — Implementation Plan

## Ordered Checklist

1. **Rust migration 020**：`src-tauri/src/db/migrations/config/020_system_tool_settings_hooks.sql`
   （`system_tool_hooks_state` application 单例单表：双 revision + 双 JSON 块 +
   CHECK 约束）；注册进 `db/migrations/mod.rs` `config_migrations()`；更新
   `db/migrations/mod.rs` 的 config 版本断言（19 → 20）+ 新表/约束断言；
   更新 `db/recovery.rs` LATEST config 版本（19 → 20）。
2. **Rust store**：`src-tauri/src/services/system_tools/mod.rs` + `store.rs`
   （wire DTO、双聚合状态、load/set/reset × 2、惰性 seed 与 Mock fixture 逐字
   一致、domain validator 全量镜像、单事务提交、reset 测试边界、10 个单测）。
3. **Rust commands**：`src-tauri/src/commands/system_tools.rs`（6 个命令）；
   `commands/mod.rs` + `services/mod.rs` 注册模块；`lib.rs` 增加
   `system_tools_store` 字段 + 构造 + `tauri::generate_handler!` 注册。
4. **Rust 验证**：`cargo fmt` + `cargo clippy --all-targets -- -D warnings` +
   `cargo test`。
5. **TS domain**：`src/domain/systemTools.ts` 扩宽 capabilities（双变体类型 +
   `systemToolSettingsTauriCapabilities`/`hookTauriCapabilities` + 双变体校验）；
   `systemToolPermissionDescription` allow-always 文案中性化；`systemTools.test.ts`
   增加双变体用例。
6. **TS fixture**：`src/mocks/fixtures/systemToolsFixtures.ts` capabilityExplanation
   中性化（与 Rust seed 逐字一致）。
7. **TS IPC/mapper**：`src/adapters/tauri/ipc/systemTools.ts` + `mappers/systemToolsMapper.ts`
   + mapper 测试。
8. **TS services**：`TauriSystemToolSettingsService`/`TauriHookService` + 两个
   transport 测试。
9. **TS composition**：`runtimeConfig.ts` 两个 key；`createAppServices.ts` 路由；
   `runtimeConfig.test.ts`/`createAppServices.test.ts`（全量 features 字面量机械
   补齐 + 独立路由/回滚/浏览器回退断言 + 单键路由用例）更新。
10. **Security policy**：`scripts/security-capability-policy.json`
    （runtimeFeatureKeys + compositionImports + `hook` gate 双端 pin）；
    `src/test/security-capability-gate.test.ts` fixture（runtimeConfig 类型字面量
    + composition 双端 ternary）。
11. **UI 文案**：`SystemToolsView.tsx` 头部/边界提示/Hook 状态 capability 驱动 +
    `useSystemToolsState.ts` reset 确认文案 capability 驱动；视图测试补 Tauri
    变体用例。
12. **TS 验证**：`pnpm tsc` + `npx vitest run` + `pnpm build`（含 check:hardcoding
    + check:security）。
13. **文档**：`BACKEND_ROADMAP.md`（9.3.1 完成 + 实际交付 + 矩阵两行 + 下一步
    → 9.4.1）；任务 design.md/implement.md 补齐。
14. **门禁**：`node .trellis/scripts/verify_contracts.mjs` +
    `node .trellis/scripts/verify_backend_roadmap.mjs` + 全量 cargo/pnpm 绿。

## Validation Commands

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm tsc --noEmit
npx vitest run
pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
```

## Review Gates

- **Gate 1（实现后）**：cargo fmt/clippy/test 全绿；新增 6 命令已注册。
- **Gate 2（TS 侧）**：tsc/vitest/build（含 check:security）全绿；
  `hook` gate 双端 pin 与 composition 双端 ternary 一致。
- **Gate 3（文档）**：`verify_backend_roadmap.mjs` 通过；矩阵
  systemToolSettings/hooks → IPC complete；下一步 → 9.4.1。

## Rollback

- 单键回退：`systemToolSettings`/`hooks` → `'mock'`（config 改动，数据保留）。
- 无 down migration；migration 020 additive，v19 升级 v20 保行。
