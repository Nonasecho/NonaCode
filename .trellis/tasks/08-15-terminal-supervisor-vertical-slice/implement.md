# Terminal And Background Job Supervisor (Task 9.1.1) — Implementation Plan

## Scope

把 `terminal` 与 `backgroundJobs` 从 Mock-only 换成真实 Tauri 后端（确定性模拟
process supervisor，见 design.md R1 决策），完成契约方法、IPC、composition、
安全 policy、测试与文档。

## Ordered Checklist

1. **Rust migration**：`src-tauri/src/db/migrations/config/018_terminal_jobs.sql`
   （`terminal_jobs_workspace_state` 表）；`db/migrations/mod.rs` 注册 + 版本断言
   17→18 + 迁移升级测试。
2. **Rust store**：`src-tauri/src/services/terminal_jobs/{mod.rs,store.rs}`——
   capabilities DTO、input DTO、session/job/snapshot DTO、store 方法
   （load_sessions/create_session/submit_input/resize_session/stop_session/
   close_session/load_jobs/start_job/stop_job/reset）、验证、seed、`#[cfg(test)]`
   单测（转移全表、容量、乐观锁、stale/not-found、no-op 不 bump、shutdown 无子进程、
   fixture 模板逐字一致、reopen 恢复）。
3. **Rust commands**：`src-tauri/src/commands/terminal_jobs.rs` 11 个命令；
   `commands/mod.rs`、`services/mod.rs`、`lib.rs`（AppState + `generate_handler!`
   注册）。
4. **TS domain 扩宽**：`src/domain/terminalJobs.ts` capabilities 联合 +
   `terminalTauriCapabilities`/`backgroundJobTauriCapabilities` + `capabilitiesEqual`
   双变体；domain 测试补齐。
5. **TS IPC + mapper**：`src/adapters/tauri/ipc/terminalJobs.ts` +
   `mappers/terminalJobsMapper.ts` + `terminalJobsMapper.test.ts`。
6. **TS services**：`src/services/TauriTerminalService.ts` +
   `TauriBackgroundJobService.ts` + transport 测试。
7. **Composition**：`src/app/runtimeConfig.ts` 两个 key；
   `src/app/createAppServices.ts` 路由；`src/app/createAppServices.test.ts` +
   `runtimeConfig.test.ts` 断言；`scripts/security-capability-policy.json`
   （runtimeFeatureKeys/compositionImports/terminal gate 双端 pin）。
8. **文档**：`BACKEND_ROADMAP.md`（9.1.1 已完成 + 矩阵 terminal/backgroundJobs →
   IPC complete + "下一步" → 9.2.1）；本任务 design.md/implement.md 补齐；
   `implement.jsonl`/`check.jsonl` 更新（如需）。
9. **门禁**：`cargo fmt`/`clippy -D warnings`/`cargo test` +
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

- 每一步独立可回滚（git）；composition 回滚 = 两 key 改回 `'mock'`。
- 若门禁失败：先修门禁失败项再继续；migration 升级测试失败先修迁移。
