# Implement：确定性 Mock 场景运行时

## Branch

`feat/mock-scenario-runtime`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 Scenario、MockClock、MockEventBus 和 reset 契约。
- [ ] 实现固定 fixture 克隆与可变 store。
- [ ] 实现可控 resolve/reject delay。
- [ ] 实现事件订阅、取消和顺序保证。
- [ ] 增加 reset、fake timer、多实例隔离和 unsubscribe 测试。

## Test Gate

```text
pnpm test --run
pnpm build
```

## Merge Gate

压缩为一个提交后 fast-forward 合入 master；禁止夹带任何具体页面实现。
