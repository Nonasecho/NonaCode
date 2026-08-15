# Terminal And System Tools Integration Gate (Task 9.4.1)

## Goal

验证 supervisor、tunnel、settings/hooks 在统一 policy 下运行。Phase 9 收尾集成门禁: 以测试为主,除非暴露缺陷否则不改生产代码。

## Requirements

- **R1**: Rust 集成测试(参照 automation/workflow_execution/mcp_hubs_integration_tests.rs 范式): terminal/backgroundJobs + tunnel + system tools/hooks 在同一 policy 下的跨聚合场景: 权限默认值(ask/allow-always/deny)、危险命令/路径拒绝(terminal 命令与 workspace 路径校验)、端口拒绝(tunnel port 1-65535 外 + 同 workspace active 冲突)、应用退出清理(重开一致、无瞬态/无 OS 句柄)、资源上限(sessions ≤12/jobs ≤50/output 行上限)。
- **R2**: policy 一致性: capabilities 全链如实(execution/hostExecution/networkExposure/registration disabled);enforcement 恒 deny 核对(不新增执行面)。
- **R3**: Mock rollback: TS composition 中 terminal/backgroundJobs/tunnel/systemToolSettings/hooks 五槽逐键路由与回退断言(核对/补齐 createAppServices.test.ts)。
- **R4**: 平台差异: Windows 路径/命令校验的确定性断言(平台归一 workspace_path_key);文档: BACKEND_ROADMAP Task 9.4.1 标记完成 + 实际交付;"下一步" → Task 10.1.1;写 design.md/implement.md。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 9.4.1 标记完成

## 不在范围

- Phase 10 新服务、真实进程/网络执行、新 IPC 面
