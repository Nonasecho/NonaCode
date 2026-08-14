# Message Bus And Todo Vertical Slice (Task 6.3.1)

## Goal

按 shared execution coordination store 实现 MessageBus 与 Todo 的真实 Tauri 后端,替换当前共享的 Mock。MessageBus 契约 `loadMessages` / `sendMessage`;Todo 契约 `loadTodos` / `mutateTodo`。executionPolicy(Task 6.2.1)已完成并保持现状。

## Requirements

- **R1**: shared execution coordination store:message bus + todo 的 per-workspace 持久化(config DB,新 migration),沿用 stage_workflow(010)/execution_policy(011)的 aggregate 模式(workspace_path_key 分区、惰性 seed、全删全插 persist)。
- **R2**: MessageBus 双乐观锁:messageBus revision + agent catalog revision(发送/加载均校验;agent identity 校验 = source/target 必须存在于当前 agent catalog,否则 typed error)。
- **R3**: Todo 单乐观锁:todo revision;四种 mutation(create-todo / update-todo / set-status / remove-todo)与 domain 状态转移规则(TODO_TRANSITIONS)完全一致。
- **R4**: 校验规则与 TS domain 完全对齐:MessageBus(workspace 路径 ≤4096、agent id ≤64 且 pattern、displayName ≤80、role ≤100、body ≤4000 且 trimmed、participants ≤64、messages ≤500、时间戳规范、按 sentAt 升序、id 唯一、source≠target)与 Todo(workspace ≤4096、id ≤128 且 pattern、title ≤160、description ≤2000、items ≤200、按 createdAt 升序、updatedAt ≥ createdAt、状态枚举)。
- **R5**: scope isolation:per-workspace 数据互不泄漏;并发写入(stale revision)拒绝并返回 typed conflict。
- **R6**: 不暴露任何 execution 能力:capabilities 投影保持 delivery/mutations `simulated`、execution `unavailable`;持久化能力按真实后端投影(参照 6.2.1 的 `'session-only' | 'config'` 处理)。
- **R7**: Mock 模式保持不变(三个服务共享 MockExecutionCoordinationService/Store);仅 Tauri 模式把 messageBus/todo 拆到各自的 Tauri service。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 6.3.1 标记完成,服务矩阵 messageBus/todo → IPC complete

## 不在范围

- cron(Phase 7)、MCP/Hubs(Phase 8)、terminal/tunnel(Phase 9)、app settings(Phase 10)
- 不新增 execute contract、不启用任何高风险服务
