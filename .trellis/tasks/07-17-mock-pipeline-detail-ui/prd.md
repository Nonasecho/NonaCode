# Mock Pipeline 详情与阶段时间线

> [!WARNING]
> **已于 2026-07-18 被 A02/A03 替代。不得执行本任务或创建 `feat/mock-pipeline-detail-ui`；以下内容仅作为历史记录保留。**

## Goal

用确定性 Mock 验证后台任务并行、阶段推进和审计打回的最终页面表达，同时明确真实 Ledger 与 Mock Runtime 的能力差异。

## Scope

- Pipeline/Stage 完整领域 DTO。
- 活跃列表、详情面板和阶段时间线。
- provider/model、执行模式、耗时、summary、retry count。
- queued → running → review rejected → coding retry → completed。
- 多 Pipeline 并行，主对话不阻塞。
- Mock/真实 Ledger capability 标识。

## Acceptance Criteria

- [ ] 场景脚本可重复推进完整状态链。
- [ ] 两条以上 Pipeline 并行更新互不串扰。
- [ ] 审计打回和重试关系在时间线上清晰可见。
- [ ] 详情关闭/重开保持选中 Pipeline 状态。
- [ ] Tauri Ledger 模式不伪造 provider/model 或真实执行能力。
- [ ] 组件测试和构建通过。

## Final Main Commit

`feat(frontend): add mock pipeline detail and stage timeline`
