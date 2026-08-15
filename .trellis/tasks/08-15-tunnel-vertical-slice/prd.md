# Tunnel Vertical Slice (Task 9.2.1)

## Goal

实现受 policy 保护的 tunnel 查询、创建和停止,把 `tunnel` 槽从 Mock-only 换成真实 Tauri 后端。契约 `getCapabilities` / `load` / `create` / `stop`。

## Requirements

- **R1**: 执行边界由实现按仓库现实决定并记录(参照 9.1.1 的决策范式: enforcement 的 evaluate_network 恒 deny、security gate 的 tunnel 门禁状态为决策依据): 确定模拟边界或受控运行时;capabilities 如实投影(exposure/persistence 真实变体,hostExecution/networkExposure 保持 disabled)。
- **R2**: 状态机与 domain `src/domain/tunnel.ts`(329 行,完整阅读)逐一致: 每 workspace 至多一个 tunnel(active/stopped/failed)、create/stop 语义(port collision、bind scope、stop 保留状态)、revision 乐观锁、bounds(workspace ≤4096、id ≤96、publicUrl ≤2048、failureMessage ≤500、port 1-65535;UTF-16)。
- **R3**: policy: network denial 语义与 capabilities 如实;bind scope(workspace 隔离)、restart/cleanup(重开恢复、无部分状态)有测试覆盖。
- **R4**: 命令(tunnel_load/create/stop + capabilities 静态)+ IPC DTO + mapper(runtime 校验)+ TauriTunnelService;feature key `tunnel` 路由;Mock fallback 保留;capabilities 域扩宽。
- **R5**: 文档与 Roadmap 更新(9.2.1 已完成;矩阵 tunnel 行如实;"下一步" → 9.3.1);design/implement 补齐;升级 fixture 若新 migration。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 9.2.1 标记完成,服务矩阵 `tunnel` 行如实更新

## 不在范围

- system tool settings(9.3.1)、真实网络暴露
