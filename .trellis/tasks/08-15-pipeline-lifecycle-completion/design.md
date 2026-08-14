# Pipeline Lifecycle Completion — Design (Task 6.4.1)

## 边界与目标

补齐 PipelineService 缺失的 lifecycle query/mutation;queryActive/queryDetail/create 保持兼容;execution capability 保持 unavailable(不实现执行引擎)。Mock 语义为权威参照。

## 状态模型与持久化

- chat-history migration 018: `pipeline_lifecycle` 表(pipeline_id PK、cwd_key 分区、phase CHECK 七相、revision ≥1、rejection_reason/applied_at;FK cascade 自 pipeline_ledger)。
- 惰性 seed:首次访问从 ledger 推导(created/无条目 → idle;running 末条目 → executing/reviewing;rejected+summary → rejected;completed → completed),不重写既有 ledger 数据;新建 pipeline 由 `create_pipeline_with_intake` 同事务 seed(executing/intake)。旧 pipeline 惰性 seed 为 idle(只读降级,known limitation)。

## 状态机与校验

- 七相(idle/executing/reviewing/rejected/retrying/completed/applied)+ 四 action(complete-stage/reject-review/retry-stage/apply-result),转移表与 domain PIPELINE_LIFECYCLE_ACTIONS 完全一致;availableActions 顺序一致。
- 单事务: 输入校验 → active workspace guard(workspacePath == pipeline.cwd)→ expectedRevision 乐观锁 → phase 动作可用性 → 应用 → 状态校验 → upsert;失败整体回滚。
- reject-review: rejectionReason 必填、trimmed、≤500 UTF-16;其它 action 禁止携带。
- 阶段序列: 代码内固定 `["intake","design","coding","review"]`(不从 stages_snapshot_json 派生);apply 回执为 code-owned 常量(仅 ledger,无文件/工作区写入);时间戳单调(+1s 对齐 Mock)。

## Wire 与 TS 侧

- 新命令 snake_case(`query_pipeline_lifecycle`/`mutate_pipeline_lifecycle`),与 ledger 既有命令一致;DTO 信封 camelCase,内嵌 summary/detail 保持 legacy snake_case;mapper 转 camelCase + 域校验。
- `TauriPipelineService` 两方法接真实 IPC;capabilities.lifecycleMutations → 'simulated'(可用判定统一为 `!== 'unavailable'`);PipelineController/AppShell/pipelinePresentation 消费方随之可用。
- feature key `pipeline` 已在 runtimeConfig/security policy inventory,无新权限面。

## 已知限制

- 旧 pipeline 惰性 seed idle 不可推进(只读降级,PRD 指定)。
- running 条目不携带 provider/model 归属(execution unavailable 的既有边界)。
