# Implement：Mock Pipeline 详情与阶段时间线

> [!WARNING]
> **已于 2026-07-18 被 A02/A03 替代。不得执行本计划或创建旧分支；以下内容仅作为历史记录保留。**

## Branch

`feat/mock-pipeline-detail-ui`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 Pipeline/Stage 状态与详情契约。
- [ ] 创建并行 Pipeline fixture 和演进脚本。
- [ ] 扩展 Pipeline 列表卡片。
- [ ] 实现详情面板和阶段时间线。
- [ ] 展示 provider/model/mode/policy/summary/retry。
- [ ] 增加 capability 标识。
- [ ] 覆盖并行、打回、重试、详情选择和 reset 测试。

## Test Gate

```text
pnpm test --run
pnpm build
浏览器：完整演进、并行任务、reset
Tauri：现有 Ledger 查询/创建不回归
```

## Merge Gate

视觉和状态机验收通过后压缩为一个提交并 fast-forward 合入 master。
