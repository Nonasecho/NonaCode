# MCP Server Lifecycle, Tools And Diagnostics (Task 8.2.2)

## Goal

实现受 policy 保护的 server lifecycle 和诊断,补齐 `mcpServer` 契约剩余 6 方法: `enable` / `disable` / `restart` / `testConnection` / `diagnose` / `listTools`。基于 8.2.1 的配置面(config 016)。

## Requirements

- **R1**: lifecycle 状态机与 domain `src/domain/mcpServer.ts` 逐一致(disabled/enabling/running/disabling/restarting/error + health untested/healthy/unhealthy;transition 规则、typed error、revision 乐观锁沿用 8.2.1 的双锁模式)。
- **R2**: process/transport runtime 的边界由实现按仓库现实与 security-capability-gate 决定并在 design.md 记录理由: 若真实 spawn stdio,必须经 execution policy 判定并遵守 deny;若 policy 恒 deny 且不满足路线图验收,则以最小安全实现满足验收(如 supervised runtime + policy 门禁下允许白名单/受控 spawn,或明确模拟边界);无论哪种,timeout、crash cleanup、stop/close 清理必须可测。
- **R3**: stdio/streamable-http/sse 三 transport 的 testConnection 语义与 Mock 逐一致(含 timeout、失败隔离、secret redaction——headers/env 秘值绝不进入错误/日志/快照)。
- **R4**: diagnose: 诊断报告结构与 domain 一致(checks、severity、detail 上限);诊断稳定性(同输入同输出、无秘值泄漏)。
- **R5**: listTools: tool schema validation(property type/description/enum 上限与 domain 一致);工具数据来源与 Mock 逐一致(fixture 投影或真实发现,由实现按验收选择并记录)。
- **R6**: 命令 mcp_server_enable/disable/restart/test_connection/diagnose/list_tools + IPC DTO + mapper(runtime 校验)+ TauriMcpServerService 六方法接真实 IPC;feature key/接线沿用 8.2.1;capabilities 域按真实能力更新(lifecycle/connectionTest/diagnostics/toolDiscovery;toolExecution/hostExecution/networkAccess 保持 disabled 或按 R2 决策如实);Mock fallback 保留。
- **R7**: 文档与 Roadmap 更新(8.2.2 已完成;矩阵 mcpServer → IPC complete;"下一步" → 8.3.1);design/implement 补齐;升级 fixture 若 schema 变化。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 8.2.2 标记完成,服务矩阵 `mcpServer` → IPC complete

## 不在范围

- ClawHub(8.3.1)、MCP 集成门禁(8.4.1)、真实 tool 执行(toolExecution 保持 disabled)
