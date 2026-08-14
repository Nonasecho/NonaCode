# MCP And Hubs Integration Gate (Task 8.4.1)

## Goal

验证 hub -> config -> lifecycle/tools 及 ClawHub -> SkillLibrary 全链。Phase 8 收尾集成门禁: 以测试为主,除非暴露缺陷否则不改生产代码。

## Requirements

- **R1**: Rust 集成测试(参照 automation/workflow_execution_integration_tests.rs 范式): mcpHub install → mcpServer 投影(create 引用 installed source)→ lifecycle(enable/restart/testConnection/diagnose/listTools)→ 状态与 revision 一致;ClawHub mutate → skillLibrary 投影(install/update/replace、删除回退)。
- **R2**: 离线/失败安装: catalog 缓存为唯一来源、未知/未安装 source 拒绝、失败安装不产生部分状态。
- **R3**: 进程崩溃语义: 瞬态状态不持久化、事务回滚、重开后状态一致(与 8.2.2 的模拟边界一致)。
- **R4**: policy denial: 相关 capability 保持 disabled(hostExecution/networkAccess/toolExecution/packageExecution),enforcement 判定恒 deny(核对,不新增执行面)。
- **R5**: 逐服务 rollback: TS composition 中 mcpHub/mcpServer/clawHub 逐键路由与回退断言(核对/补齐 createAppServices.test.ts);混源边界(mcpServer 回退 Mock 而 mcpHub 保持 Tauri 等)有明确断言或记录。
- **R6**: 资源清理: 测试后 DB/临时资源清理(既有范式);文档: BACKEND_ROADMAP Task 8.4.1 标记完成 + 实际交付;"下一步" → Task 9.1.1;写 design.md/implement.md。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 8.4.1 标记完成

## 不在范围

- Phase 9+ 新服务、真实进程/网络执行、新 IPC 面
