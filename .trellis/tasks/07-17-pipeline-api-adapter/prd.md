# Pipeline Ledger API Adapter 化

## Goal

隔离现有 Pipeline Ledger IPC，并将前端 snake_case 响应映射为稳定领域 DTO，不扩大为真实 Agent 执行器。

## Scope

- `PipelineApi` 契约与 `TauriPipelineApi`。
- active pipeline 查询、详情查询和创建流程封装。
- `create → start → append intake` 现有流程集中在 controller，UI 不直接调用三个 command。
- request epoch 与 active workspace path 校验。
- 明确 Ledger capability，不将数据库 running 状态伪装为真实模型运行。

## Acceptance Criteria

- [ ] Pipeline 组件不直接调用 `invoke()`。
- [ ] snake_case IPC DTO 只存在于 Tauri Adapter 边界。
- [ ] 创建 Pipeline 使用当前 active workspace，切换竞态不会写错 cwd。
- [ ] 三步调用任一步失败均产生可测试错误状态。
- [ ] 当前列表、刷新和创建行为不回归。
- [ ] 单元测试、构建和 Tauri 冒烟通过。

## Final Main Commit

`refactor(frontend): move pipeline ledger behind typed adapter`
