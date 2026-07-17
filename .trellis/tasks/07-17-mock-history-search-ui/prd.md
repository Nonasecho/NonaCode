# Mock 用户消息历史搜索与定位

## Goal

确认单工作空间历史搜索的最终交互：只返回 user 消息，结果可定位到尚未加载的历史位置并高亮原消息。

## Scope

- Search DTO、cursor、snippet 和 message locator。
- 搜索面板、查询状态、空结果、错误和分页。
- 只返回 user role；assistant 内容即使命中也不展示。
- 点击结果后加载所需 Mock page/segment、滚动并短暂高亮。
- 查询切换时丢弃旧结果。

## Acceptance Criteria

- [ ] user/assistant 同词 fixture 只返回 user 消息。
- [ ] 空查询不发起搜索；快速输入不会显示迟到结果。
- [ ] 未加载消息可以通过 locator 加载并定位。
- [ ] 定位后存在可见高亮和无障碍反馈。
- [ ] 搜索失败可重试且不破坏当前对话。
- [ ] 组件测试和构建通过。

## Final Main Commit

`feat(frontend): add mock user-history search and navigation`
