# Phase 0 Readiness Baseline

## 已完成的 Phase 0 交付（证据）

- 0.1.1 Contract Verification：`.trellis/scripts/verify_contracts.mjs`（40 contracts / 40 slots，AST 基线）。
- 0.2.1 Backend Spec And IPC Convention：`.trellis/spec/backend/`（index、rust-structure、ipc-convention、vertical-slice-template、compatibility-decisions）。
- 0.3.1 Shared IPC Error：`src-tauri/src/commands/error.rs`、`src-tauri/src/services/error.rs`、TS `AppError.fromUnknown` 结构化/兼容双读。
- 0.4.1 Security Gate：`scripts/security-capability-gate.mjs` + `security-capability-policy.json`（exact allowlist、6 个 service gates、accepted risks SEC-CSP-NULL / SEC-CORE-DEFAULT，owner 均为 Task 0.8.1）。
- 0.5.1 Migration Harness：`src-tauri/src/db/recovery.rs`（v11/v0/v2 fixtures、WAL-safe backup/restore、cross-DB repair）+ `.trellis/spec/backend/migration-recovery.md`。
- 0.6.1 Feature Routing：`src/app/runtimeConfig.ts`（RUNTIME_FEATURE_KEYS、resolveEffectiveDataSource）+ `.trellis/spec/backend/feature-routing.md`；Tauri→Mock 回退已有自动测试（createAppServices.test.ts 浏览器回退用例）。
- 0.7.1 Lifecycle（设计已完成，待实施）：`.trellis/tasks/07-26-lifecycle-cancellation-observability/`。

## 0.8.1 的 Roadmap 契约

- 目标：验证后续任务可以按统一模板安全实施和回退。覆盖 Tasks 0.1.1-0.7.1。
- 交付物：readiness report、smoke fixture、首批 child-task template。
- 依赖：Task 0.3.1、0.4.1、0.5.1、0.6.1、0.7.1（0.7.1 必须先实施完成）。
- 验收：质量命令通过；从 Tauri 切回 Mock 的示例被自动测试；所有 blocker 有 owner。

## 关键未决项（0.8.1 必须处置）

- `csp: null` 与 `core:default` 两条 accepted risks 的 removalCondition 都要求 packaged runtime smoke 证据；0.8.1 是 owner——需执行 packaged/dev smoke 后收紧，或凭证据把风险重新指派给具体后续任务。
- Tauri→Mock 回退示例测试已存在（0.6.1 交付）；0.8.1 需在 readiness report 中引用并确认覆盖面（三 feature + platform）。
- 首批 child-task template 目标消费者：Phase 1 Tasks 1.1.1-1.3.1（Conversation/Transcript/Search 纵向切片）。

## 约束提醒

- packaged smoke 需要 `cargo tauri build` 或 dev 运行，耗时且依赖本机环境；设计需允许"dev-run smoke + 显式记录 packaged 验证欠账"的降级路径，但不得把风险记录静默留在原地。
- 仓库无 `pnpm lint`；门禁命令以 backend index 列表为准。
