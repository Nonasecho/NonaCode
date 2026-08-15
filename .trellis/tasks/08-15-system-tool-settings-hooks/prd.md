# System Tool Settings And Hooks (Task 9.3.1)

## Goal

按 shared store 实现系统工具权限设置和 hook enablement,把 `systemToolSettings` 与 `hooks` 两个槽从 Mock-only 换成真实 Tauri 后端。SystemTool 契约: load/setPermission/reset;Hook 契约: load/setEnabled/reset。

## Requirements

- **R1**: shared store 持久化(config DB,新 migration 020): system tool 权限目录(6 个 SYSTEM_TOOL_IDS × permission ask/allow-always/deny)+ hook enablement(4 个 HOOK_IDS × enabled)+ 各自 revision;application scope(契约无 workspace 参数);惰性 seed 与 Mock fixture 逐一致。
- **R2**: 状态机与 domain `src/domain/systemTools.ts`(464 行,完整阅读)逐一致: setPermission/setEnabled/reset 语义、revision 乐观锁、permission defaults、bounds(全部,UTF-16)。
- **R3**: scope isolation(application 单例)+ hook enablement 与 policy 一致(execution/registration 保持 disabled;hook enablement 只做配置,不注册真实 hook 执行);不新增 contract 外的脚本执行方法。
- **R4**: 命令(system_tool_settings_load/set_permission/reset + hook_settings_load/set_enabled/reset,getCapabilities 若无则按契约)+ IPC DTO + mapper(runtime 校验)+ TauriSystemToolSettingsService/TauriHookService;feature key `systemToolSettings`/`hooks` 路由;Mock fallback 保留;capabilities 域扩宽(adapter/persistence 真实变体;execution/hostExecution/registration 保持 disabled)。
- **R5**: 升级 fixture;文档与 Roadmap 更新(9.3.1 已完成;矩阵 systemToolSettings/hooks → 如实;"下一步" → 9.4.1);design/implement 补齐。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 9.3.1 标记完成,服务矩阵 systemToolSettings/hooks 行如实更新

## 不在范围

- terminal/tunnel 执行面、真实 hook 注册/执行、Phase 10
