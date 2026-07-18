# Mock Skills 与 ClawHub 页面

> [!WARNING]
> **已于 2026-07-18 被 K01/K02/K03 替代。不得执行本任务或创建 `feat/mock-skills-ui`；以下内容仅作为历史记录保留。**

## Goal

确认 Skills 管理、ClawHub 检索安装和阶段绑定的最终交互，为后续真实 SkillsManager Adapter 提供稳定契约。

## Scope

- Installed Skills 列表、详情、校验和删除状态。
- ClawHub 搜索、分页、安装中、成功、冲突和失败。
- conflict policy 和版本信息展示。
- Skill 与稳定 Stage ID 的绑定/解绑。
- 页面明确标记 Mock 预览，不伪装文件系统已安装。

## Acceptance Criteria

- [ ] 已安装、空、搜索、分页、安装中、冲突、无效和失败状态可测试。
- [ ] 重复安装和版本冲突有明确选择，不静默覆盖。
- [ ] 绑定只允许引用存在的 Stage ID。
- [ ] 删除/安装失败不破坏最后有效列表。
- [ ] reset 后恢复固定 fixture 和绑定。
- [ ] 组件测试和构建通过。

## Final Main Commit

`feat(frontend): add mock skills and ClawHub surface`
