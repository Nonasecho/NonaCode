# Implement：Mock 用户消息历史搜索与定位

## Branch

`feat/mock-history-search-ui`，从 Mock Chat Thread 合入后的最新 master 创建。

## Steps

- [ ] 扩展 ChatApi 搜索和 locator 契约。
- [ ] 增加 user/assistant 对照 fixture。
- [ ] 实现搜索输入、结果列表和分页状态。
- [ ] 实现请求 epoch/debounce 控制。
- [ ] 实现 ensure-visible、scroll 和 highlight。
- [ ] 覆盖 role filter、迟到响应、未加载定位和错误重试测试。

## Test Gate

```text
pnpm test --run
pnpm build
浏览器：搜索命中、空结果、定位未加载消息
```

## Merge Gate

完成全部搜索验收后压缩为一个提交并 fast-forward 合入 master。
