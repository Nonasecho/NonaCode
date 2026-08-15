# Capability And Platform Ownership Decision (Task 10.3.1)

## Goal

确认 Capability 与 Platform 两个 frontend/platform contracts 的归属是否保持现状,不为"后端化率"制造无意义 Rust IPC;落实 ownership decision、服务矩阵更新与必要测试。本任务默认**不新增 Rust commands**。

## Requirements

- **R1**: ownership decision: 逐方法审计 Capability(getQuickActions/getToolActions/getToolDockSurfaceCatalog/getRecentThreads/getPipelineQuickPrompt)与 Platform(directory/confirm ports)的调用方、数据来源、权限边界;按"UI icon/catalog 投影 vs 后端数据"的准则判定 Retained(frontend/platform 层)或需后端化;结论写入 design.md 与 BACKEND_ROADMAP。
- **R2**: 默认不新增 Rust commands;仅在有真实数据/权限边界时才允许(需在 decision 中给出证据),且服务矩阵如实标注。
- **R3**: Platform plugin 使用被测试: Tauri dialog plugin 的 directory/confirm 路径有测试覆盖(核对/补齐现有 coverage)。
- **R4**: 服务矩阵更新: capability/platform 两行状态与说明按决策更新(Retained / Mock-only / IPC partial/complete 依实);"下一步" → Task 10.4.1。
- **R5**: 文档: BACKEND_ROADMAP Task 10.3.1 标记完成 + 实际交付;design.md/implement.md 补齐。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 10.3.1 标记完成,服务矩阵 capability/platform 行如实更新

## 不在范围

- 10.4.1 parity matrix、10.5.1 release gate
