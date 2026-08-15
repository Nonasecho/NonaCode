# Tunnel Vertical Slice (Task 9.2.1) — Implementation Plan

## Scope

把 `tunnel` 从 Mock-only 换成真实 Tauri 后端（确定性模拟 tunnel runtime，见
design.md R1 决策），完成契约方法、IPC、composition、安全 policy、测试与文档。

## Ordered Checklist

1. **Rust migration**：`src-tauri/src/db/migrations/config/019_tunnel_workspace_state.sql`
   （`tunnel_workspace_state` 表）；`db/migrations/mod.rs` 注册 + 版本断言
   18→19 + 迁移升级测试。
2. **Rust store**：`src-tauri/src/services/tunnel/{mod.rs,store.rs}`——
   capabilities DTO、input DTO、tunnel/snapshot DTO、store 方法
   （get_capabilities/load/create/stop/reset）、验证（domain 逐条对齐）、
   lazy seed（`/mock/workspace` rich fixture 逐字一致）、`#[cfg(test)]`
   单测（fixture 加载、workspace 隔离、create/stop 转移、active 冲突、
   stale/not-found/not-active、非法 action/port/id、路径 policy、camelCase
   wire、reopen 恢复、reset 幂等、URL 校验）。
3. **Rust commands**：`src-tauri/src/commands/tunnel.rs` 4 个命令；
   `commands/mod.rs`、`services/mod.rs`、`lib.rs`（AppState + `generate_handler!`
   注册）。
4. **TS domain 扩宽**：`src/domain/tunnel.ts` capabilities 联合 +
   `tunnelTauriCapabilities` + `capabilitiesEqual` 双变体；domain 测试补齐。
5. **TS IPC + mapper**：`src/adapters/tauri/ipc/tunnel.ts` +
   `mappers/tunnelMapper.ts`（nullable tunnel 显式处理）+ `tunnelMapper.test.ts`。
6. **TS service**：`src/services/TauriTunnelService.ts` + transport 测试。
7. **Composition**：`src/app/runtimeConfig.ts` 加 `tunnel` key；
   `src/app/createAppServices.ts` 路由（Mock fallback 保留）；
   `src/app/createAppServices.test.ts` + `runtimeConfig.test.ts` +
   `App.test.tsx`/`AppShell.test.tsx` 断言（features 字面量补 `tunnel`）；
   `scripts/security-capability-policy.json`（runtimeFeatureKeys/
   compositionImports/tunnel gate 双端 pin）+ `security-capability-gate.test.ts`
   夹具同步。
8. **UI**：`src/features/tunnel/TunnelDockSurface.tsx` 文案 capability 驱动
   （adapter=tauri 时不带 "Mock"/"模拟" 前缀）。
9. **文档**：`BACKEND_ROADMAP.md`（9.2.1 已完成 + 矩阵 tunnel → IPC complete +
   "下一步" → 9.3.1 + config 版本 18→19）；本任务 design.md/implement.md 补齐。
10. **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` +
    `pnpm tsc`/`vitest`/`pnpm build`（含 check:security）+
    `node .trellis/scripts/verify_contracts.mjs` / `verify_backend_roadmap.mjs`。

## Validation Commands

```bash
cd src-tauri && cargo fmt && cargo clippy -- -D warnings && cargo test
cd .. && pnpm tsc --noEmit && pnpm vitest run && pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
```

## Rollback Points

- 每一步独立可回滚（git）；composition 回滚 = `tunnel` key 改回 `'mock'`。
- 若门禁失败：先修门禁失败项再继续；migration 升级测试失败先修迁移。
