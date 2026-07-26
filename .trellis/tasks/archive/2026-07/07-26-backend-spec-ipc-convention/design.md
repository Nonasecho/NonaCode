# 设计：Backend Spec And IPC Convention

## Structure

新增单仓库 spec layer：

- `.trellis/spec/backend/index.md`：入口、清单和导航。
- `.trellis/spec/backend/rust-structure.md`：Rust module/state/store/command/migration 结构。
- `.trellis/spec/backend/ipc-convention.md`：wire casing、DTO/mapper、error、command naming。
- `.trellis/spec/backend/vertical-slice-template.md`：端到端任务模板和测试矩阵。
- `.trellis/spec/backend/compatibility-decisions.md`：Health/Workspace/Pipeline 兼容决策。

## Decisions

### New Wire DTOs

新 response DTO 使用 Rust `#[serde(rename_all = "camelCase")]` 或等价显式 field rename。TS args 也使用 camelCase。即使 wire 与 domain 同为 camelCase，mapper 仍接受 `unknown`、逐字段验证并返回 detached domain value。

### Legacy Compatibility

Health/Pipeline snake_case payload 继续由现有 mapper 解码；Workspace camelCase 保持不变。现有 command names 和 argument payloads 不做批量重命名。将来若迁移 legacy casing，必须先增加双读 mapper 和 transport compatibility tests，再分阶段切换。

### Error Transition

当前 commands 返回 `Result<T, String>`。本任务只记录 legacy 规则：command 不应泄漏 secret/private payload，Tauri service 用 `AppError.fromUnknown(..., 'IPC_ERROR')` 归一。结构化 error envelope 留给 Task 0.3.1。

### Vertical Slice Boundary

一个可交付任务包含完整 chain，不把 store/command/adapter/test 拆成不同 Trellis tasks。Ledger 是通用 persistence/state-machine 参考；Workspace 仅作为 filesystem/reconciliation 特例；Health 的 command-inline query 不作为业务模板。

## Compatibility And Rollout

- 保留 Mock fallback 和 per-service feature route。
- 新真实实现只有在 mapper/transport/Rust tests 和 capability parity 通过后才可默认启用。
- Partial service 必须显式暴露 unavailable capability，并让 unsupported method 稳定失败。

## Rollback

本任务只新增规范文件。回滚时删除 backend spec layer 和 child task context entries即可；不触碰产品代码或现有 frontend spec。
