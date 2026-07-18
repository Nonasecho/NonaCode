# Implement：Mock 持久对话线程页面

> [!WARNING]
> **已于 2026-07-18 被 C03/C04/C05/C06/C07 替代。不得执行本计划或创建旧分支；以下内容仅作为历史记录保留。**

## Branch

`feat/mock-chat-thread-ui`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 Chat contract 和 fixture。
- [ ] 实现 MockChatApi 的 load/send/subscribe。
- [ ] 实现消息列表、消息块、工具调用和错误块。
- [ ] 将 composer 接入 Mock send。
- [ ] 增加 workspace 切换和迟到响应保护。
- [ ] 覆盖 empty/loading/streaming/error/long-content 测试。

## Test Gate

```text
pnpm test --run
pnpm build
浏览器：逐个切换 Chat scenario
```

## Merge Gate

视觉和行为验收完成后压缩为一个提交，再 fast-forward 合入 master。
