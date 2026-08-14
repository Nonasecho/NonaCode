# Task 7.1.1 Cron Task Vertical Slice — 完成报告

## 交付内容

- **Config migration 013**：`cron_task_catalog_state`（单例 catalogRevision）+ `cron_task` 行表（kind/script/working_directory/method/url/headers_json/body/prompt 归一化列 + 约束），seed 3 条 fixture（与 `src/mocks/fixtures/cronTaskFixtures.ts` 同源，`nextRunAt` 为 croner 精确投影）。
- **Rust store**（`src-tauri/src/services/cron_task/store.rs`）：`load/create/update/delete/enable/disable/reset`；双乐观锁（catalogRevision 锁 create/delete，taskRevision 锁 update/enable/disable）；校验与 `src/domain/cronTask.ts` 对齐（UTF-16 码元 bounds、kind/method 枚举、headers ≤50 且大小写不敏感唯一、http(s) URL、五字段 cron 表达式、Etc/UTC 下一次运行、毫秒 `Z` 时间戳）；enable/disable 语义与 Mock 一致；`reset()` 为幂等 seed 恢复（store 级测试锁定，不暴露 IPC）；capabilities 报告 `adapter=tauri`/`persistence=config`。
- **6 个命令**：`cron_task_load/create/update/delete/enable/disable`，已注册 `tauri::generate_handler!`（107 个命令）。
- **TS 边界**：`src/adapters/tauri/ipc/cronTask.ts`（DTO）、`cronTaskMapper.ts`（unknown → domain，runtime 校验 + detached）、`TauriCronTaskService.ts`（closed DTO 投影 + authored-content 错误只保留 code）。
- **Feature 路由**：`cronTasks` 独立 key，desktop 默认 Tauri、浏览器回退 Mock、单键回退覆盖；Mock fallback 保留。UI copy 按 `persistence=config` 分支。
- **Domain**：`CronTaskCapabilities` 放宽 `adapter: 'mock-scenario' | 'tauri'`、`persistence: 'session-only' | 'config'`（沿用 Agent Catalog 先例）；Mock 常量不变。
- **文档**：BACKEND_ROADMAP（Task 7.1.1 完成、矩阵 `cronTasks` → IPC complete、命令数 101→107、Mock 槽 13→12、下一步 7.2.1）；`.trellis/spec/backend/migration-recovery.md`（config 版本 12→13）；`feature-routing.md`（key 列表 + 默认策略计数）。

## 验证结果（全绿）

- `cargo fmt --check`：通过
- `cargo clippy --all-targets -- -D warnings`：通过
- `cargo test`：414 passed（原 406 + 7 store + 1 migration 升级）
- `pnpm build`（含 check:hardcoding、check:security、tsc、tsc.node、vite）：通过
- `npx vitest run`：218 files / 1875 tests 通过
- `node .trellis/scripts/verify_contracts.mjs`：通过（40 contracts / 40 slots）
- `node .trellis/scripts/verify_backend_roadmap.mjs`：通过
- `git diff --check`：通过

## 关键决策与假设

- **reset 边界**：按 PRD R5（6 命令）与 R3，reset 不做 IPC 命令；Rust store 提供幂等 seed 恢复（测试锁定：reset 两次 == 一次，load == 初始 seed），`TauriCronTaskService.reset()` 抛 `AppError.unsupported`（不触 transport）。
- **cron 依赖**：新增纯 Rust `croner 1.0.5`（与 TS croner 同族；五字段模式自动补秒 0，`find_next_occurrence(inclusive=false)` 为严格 after，与 JS `nextRun` 一致）；安全门只审计 tauri*/tauri-plugin-* 依赖，无 policy 变更。
- **capabilities**：domain 放宽使真实后端能报告持久化；Mock 常量保持 mock-scenario/session-only。
- **时间注入**：store 持有 `now: fn() -> DateTime<Utc>`，测试注入固定时钟断言 UTC 时间戳。
- **未完成/后续**：cron run/scheduler/handoff（7.2.1/7.2.2）与真实调度执行不在本任务范围；`cronRuns` 仍 Mock-only。
