# Mock 阶段与模型配置页面

> [!WARNING]
> **已于 2026-07-18 被 A04/A06/A07 替代。不得执行本任务或创建 `feat/mock-stage-config-ui`；以下内容仅作为历史记录保留。**

## Goal

确认 workspace 级阶段配置的最终交互和 DTO，为后续真实 StageConfig 持久化提供明确接口目标。

## Scope

- 默认设计、调研、编码、审计阶段。
- 阶段新增、编辑、排序、禁用和删除。
- provider/model、readonly/worktree、none/explicit/auto。
- allowed output paths 和验证错误。
- 稳定 Stage ID，供 Pipeline 和 Skills 绑定引用。
- Mock 保存、取消、失败和恢复默认值。

## Acceptance Criteria

- [ ] 默认四阶段可展示和编辑。
- [ ] 重复 ID、空名称、无模型和非法策略组合有明确错误。
- [ ] worktree/allowed paths/apply policy 的联动规则可测试。
- [ ] 保存失败不覆盖最后一次有效配置。
- [ ] reset 后恢复固定默认配置。
- [ ] 组件测试和构建通过。

## Final Main Commit

`feat(frontend): add mock stage and model configuration`
