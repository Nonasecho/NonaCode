# Message Bus And Todo Vertical Slice — Design (Task 6.3.1)

## 边界与目标

把 MessageBus 与 Todo 从共享 Mock 换成真实 Tauri 后端(shared execution coordination store)。executionPolicy(6.2.1)保持现状;Mock 模式三服务继续共享 MockExecutionCoordinationService/Store。

## 数据模型与持久化

- config migration 012: `execution_coordination_message_state`/`_message` 与 `execution_coordination_todo_state`/`_todo_item` 四张表,per-workspace 以 workspace_path_key 分区;消息行内嵌发送时冻结的 source/target identity 快照;状态表持有 revision。
- 惰性 seed:首次访问按 Mock fixture 播种固定消息/items(与 Mock parity);写入全删全插、事务内完成。

## 并发与校验

- MessageBus 双乐观锁: bus revision + agent catalog revision(identity 校验 = source/target 必须是当前 enabled Agent,读自 agent_settings store 的窄 identity-catalog helper,与写入同事务避免 TOCTOU)。
- Todo 单乐观锁: todo revision;四 mutation 与 domain TODO_TRANSITIONS 完全一致;identical update/same status 为 no-op 不 bump。
- 长度/pattern/时间戳/排序校验与 TS domain 逐条对齐,UTF-16 用 `encode_utf16().count()`。
- stale revision → typed `VALIDATION_ERROR`(字段 expectedRevision/expectedAgentCatalogRevision,与 Mock/execution_policy 约定一致);缺失 todo → `NOT_FOUND`。

## Wire 与 TS 侧

- Rust DTO camelCase;`TodoMutationRequest` internally-tagged(action);id(`message-<uuid>`/`todo-<uuid>`)与 UTC ISO 时间戳由 command 层注入。
- `TauriMessageBusService`/`TauriTodoService`: closed DTO projection、scope guard(response workspacePath 必须等于请求)、authored-content redaction(仅保留 validated code + code-owned 消息)。
- `messageBus`/`todo` feature key 独立路由(默认 tauri);domain capabilities persistence 扩宽为 `'session-only' | 'config'`(Mock 保持 session-only,Tauri 投影 config)。

## 已知有意差异

- Tauri 拒绝相对 workspace 路径(workspace_path_key 归一),Mock 接受。
- 后端 persistence 能力报 `config`;UI 文案维持 Mock 导向(UI 不在本 slice 范围)。
