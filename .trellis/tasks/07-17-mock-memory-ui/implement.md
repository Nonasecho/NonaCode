# Implement：Mock Memory 管理页面

> [!WARNING]
> **已于 2026-07-18 被 Y01/Y02/Y03 替代。不得执行本计划或创建旧分支；以下内容仅作为历史记录保留。**

## Branch

`feat/mock-memory-ui`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 MemoryApi、meta/detail/search DTO。
- [ ] 创建 confidence、supersedes、conflict、quota fixtures。
- [ ] 实现列表、筛选和搜索。
- [ ] 实现详情和关系展示。
- [ ] 实现 Mock write/update/delete 反馈。
- [ ] 覆盖空状态、搜索、冲突、quota 和失败回滚测试。

## Test Gate

```text
pnpm test --run
pnpm build
浏览器：搜索、冲突链、quota、失败和 reset
```

## Merge Gate

页面与契约验收后压缩为一个提交并 fast-forward 合入 master。
