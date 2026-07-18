# Mock Memory 管理页面

> [!WARNING]
> **已于 2026-07-18 被 Y01/Y02/Y03 替代。不得执行本任务或创建 `feat/mock-memory-ui`；以下内容仅作为历史记录保留。**

## Goal

确认结构化 Memory 的可见字段、搜索和冲突处理页面，为真实 Memory Store Adapter 提供稳定 DTO。

## Scope

- Memory list/search/detail API 和 DTO。
- scope、type、confidence、source quote、reasoning。
- supersedes、conflicts、aliases 和更新时间。
- 空、加载、搜索无结果、读取失败、quota exceeded。
- Mock write/update/delete 仅用于页面演示，并明确预览状态。

## Acceptance Criteria

- [ ] 列表、筛选、搜索和详情状态可独立测试。
- [ ] supersedes/conflict 关系可追踪且不会混为普通重复项。
- [ ] quota、body too large 和失败状态有明确反馈。
- [ ] 删除/更新失败不破坏有效列表。
- [ ] reset 后恢复固定 fixture。
- [ ] 组件测试和构建通过。

## Final Main Commit

`feat(frontend): add mock memory management surface`
