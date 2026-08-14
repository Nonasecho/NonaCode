# Execution Policy Vertical Slice — Design (Task 6.2.1)

## 边界与目标

把 ExecutionPolicy 从共享 Mock 换成真实 Tauri 后端聚合(3 个契约方法),并新增不暴露 IPC 的 enforcement 内部 API,作为高风险能力(File/Process/Network)的 authorization 来源。messageBus/todo 保持共享 Mock(Task 6.3.1)。

## 数据模型与持久化

- config migration 011:`execution_policy_state`(workspace_path_key + revision)与 `execution_policy_preference`(per-stage 行)。per-workspace 以 workspace_path_key 分区,照 stage_workflow(010)模式。
- 乐观锁:双 revision 校验 —— policy revision + stage workflow revision,任一 stale 即拒绝 mutation。

## 校验规则

- 四种合法组合:readonly/none/空、worktree/none/空、worktree/explicit|auto/≥1 路径。
- 路径校验:正斜杠、workspace 相对、normalize、无 `..`、≤24 条、每条 ≤512 字符(UTF-16 对齐 TS 域)。
- no-op 不 bump revision;restore 仅在可见变化时 bump。

## Enforcement 内部 API(不暴露 IPC)

- `evaluate_file_write`:readonly → deny;worktree + 命中 allowed_output_paths(`<prefix>/**` 前缀语义、其余精确匹配)→ allow。
- `evaluate_process` / `evaluate_network`:恒 deny(terminal/tunnel gate 未启用)。
- 每个决策走 `tracing` 审计,仅记录 code-owned 常量;被评估路径与 preference 不进入审计记录。`#[allow(dead_code)]` 为有意保留(尚无 consumer)。

## TS 侧接线

- `executionPolicy` feature key 路由:`isMock(features.executionPolicy) ? mockExecutionCoordinationService : new TauriExecutionPolicyService()`;messageBus/todo 保持共享 Mock。
- `TauriExecutionPolicyService` 3 方法 → `execution_policy_load` / `execution_policy_update_stage` / `execution_policy_restore_defaults`,响应经 `executionPolicyMapper` 运行时校验;错误归一为 code-owned 消息。
- 默认 fixture 镜像:coding=worktree/explicit + src/**、tests/**,其余 readonly/none。

## 兼容与回滚

- Browser/Mock 模式完全不变;仅桌面 Tauri 模式拆分 executionPolicy。
- 回滚点:移除 `createAppServices.ts` 中的三元即回到 Mock 共享态(现有 A07/coordination 测试约束 executionPolicy === messageBus === todo 仅在 Mock 模式)。
