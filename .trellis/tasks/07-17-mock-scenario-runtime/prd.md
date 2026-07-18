# 确定性 Mock 场景运行时

> [!WARNING]
> **本目录是重复的旧 F02 planning artifact。F02 已由 `07-18-mock-scenario-runtime` 完成；不得执行本任务或创建其分支。以下正文仅供历史追溯。**

## Goal

为 Chat、Pipeline、Memory、Skills 提供统一且可重复的 Mock 行为，不把随机计时器和临时状态散落到组件。

## Scope

- 不可变 fixture 与会话内可变 store 分离。
- 固定 ID、固定基准时间和可控 delay。
- 可订阅/取消订阅的领域事件总线。
- scenario reset、step 和 capability 描述。
- fake timers 下稳定运行。

## Acceptance Criteria

- [ ] 同一 scenario 每次 reset 后结果完全一致。
- [ ] delay、失败和事件推进可由测试控制。
- [ ] 订阅释放后不再收到事件。
- [ ] 多 feature 可创建隔离的 store，不发生数据串扰。
- [ ] 不依赖 React 组件或 Tauri runtime。
- [ ] 单元测试和构建通过。

## Final Main Commit

`feat(frontend): add deterministic mock scenario runtime`
