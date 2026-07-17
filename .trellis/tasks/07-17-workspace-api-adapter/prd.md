# Workspace API Adapter 化

## Goal

让 Workspace 页面只依赖 `WorkspaceApi` 和 feature hook，所有 Tauri `invoke()`、payload 和错误映射集中在 Adapter 中。

## Scope

- `WorkspaceApi` 契约与 `TauriWorkspaceApi`。
- Workspace hook、DTO 和展示组件边界。
- 保留添加、选择、移除、刷新和 active 恢复行为。
- 保留 request epoch、mutation guard、missing/default 规则。
- 提供一个可选的确定性 Workspace Mock 供浏览器预览。

## Acceptance Criteria

- [ ] Workspace UI/Hook 不直接调用 `invoke()`。
- [ ] Tauri Adapter 参数名和返回类型与 Rust command 一致。
- [ ] 快速切换时迟到响应不会覆盖当前 workspace。
- [ ] 添加、移除、刷新失败保持已有有效选择。
- [ ] Adapter、hook 竞态和错误状态测试通过。
- [ ] Tauri 桌面冒烟行为不回归。

## Final Main Commit

`refactor(frontend): move workspace behind typed adapter`
