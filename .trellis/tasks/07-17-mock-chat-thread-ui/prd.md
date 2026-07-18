# Mock 持久对话线程页面

> [!WARNING]
> **已于 2026-07-18 被 C03/C04/C05/C06/C07 替代。不得执行本任务或创建 `feat/mock-chat-thread-ui`；以下内容仅作为历史记录保留。**

## Goal

替换中心欢迎占位为可交互的单工作空间 Mock 对话线程，确定最终消息、发送和流式反馈效果。

## Scope

- Chat DTO、分页 cursor、ChatApi 和 MockChatApi。
- 空对话、普通长对话、代码内容、工具调用和错误状态。
- 发送用户消息、assistant streaming、停止/失败反馈。
- 切换 workspace 展示独立 thread。
- 保留 composer 和三栏布局。

## Acceptance Criteria

- [ ] 空、加载、成功、发送中、流式、错误状态可独立测试。
- [ ] 切换 workspace 不串消息，迟到结果不覆盖当前 thread。
- [ ] 长内容和代码块不破坏布局。
- [ ] 发送后用户消息立即可见，Mock assistant 按事件更新。
- [ ] 本任务不实现搜索面板。
- [ ] 组件测试和构建通过。

## Final Main Commit

`feat(frontend): add mock persistent chat thread`
