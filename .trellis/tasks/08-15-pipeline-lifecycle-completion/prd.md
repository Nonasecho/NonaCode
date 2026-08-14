# Pipeline Lifecycle Completion (Task 6.4.1)

## Goal

补齐 PipelineService 明确缺失的 lifecycle query/mutation。现有 `queryActive`, `queryDetail`, `create` 保持兼容;实现 `queryLifecycle`, `mutateLifecycle` 并更新 `capabilities`。真实后端目前 `TauriPipelineService.queryLifecycle/mutateLifecycle` 为 unsupported 桩。

## Requirements

- **R1**: lifecycle state model 持久化:pipelineId 键控,phase(idle/executing/reviewing/rejected/retrying/completed/applied)+ revision + activeStageId + rejectionReason + appliedAt;与 TS domain `src/domain/pipeline.ts` 完全一致(可用动作表 PIPELINE_LIFECYCLE_ACTIONS、rejectionReason ≤500 且 trimmed)。
- **R2**: `mutateLifecycle` 四种 action(complete-stage / reject-review / retry-stage / apply-result)按 domain 状态转移执行;非法 action → typed validation error;stale expectedRevision → typed conflict/validation error(与项目既有错误约定一致,参照 6.2.1/6.3.1)。
- **R3**: mutation 返回 `PipelineLifecycleMutationResult`(workspacePath + summary + detail + lifecycle),summary/detail 与既有 ledger 查询一致;queryLifecycle 返回 `PipelineLifecycleSnapshot`(含 availableActions 投影)。
- **R4**: active workspace guard:lifecycle 的 workspacePath 必须与 pipeline 记录的 cwd 一致,不一致拒绝。
- **R5**: restart recovery:lifecycle 状态持久化,重启后可恢复(单飞/幂等语义);旧 ledger 兼容:lifecycle 表落地前已创建的 pipeline 可正常加载(惰性 seed 初始 phase,不丢既有数据)。
- **R6**: capabilities 更新:`lifecycleMutations` 从 `unavailable` 改为真实能力;`source/detail/execution` 保持;Mock fallback 保留(mock 模式语义不变)。
- **R7**: TS 侧:`TauriPipelineService` 两个桩替换为真实 IPC(DTO + mapper + runtime 校验);feature key `pipeline` 路由(默认 tauri)与 security policy inventory 同步。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 6.4.1 标记完成,服务矩阵 `pipeline` 行 → IPC complete

## 不在范围

- cron(Phase 7)、MCP/Hubs(Phase 8)、terminal/tunnel(Phase 9)、app settings(Phase 10)
- 不实现 pipeline 执行引擎(execution 保持 unavailable)
