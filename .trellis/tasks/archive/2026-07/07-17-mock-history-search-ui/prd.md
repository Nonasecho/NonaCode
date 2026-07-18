# Mock User History Search and Navigation

## Goal

为当前 workspace 提供可替换的 typed History Search contract、确定性 Mock 搜索面板和 message locator，使用户能从分页结果导航到尚未加载的原始 user 消息并获得可见/无障碍高亮反馈。

## Requirements

- 定义 camelCase search query/page/result/snippet、role、cursor、message locator 和 loaded segment DTO；UI 不接触 SQLite/FTS shape。
- 定义 `HistorySearchService.search()` 与 `loadSegment()`；本任务只提供 deterministic Mock implementation。
- 搜索严格限定当前 workspace 和 `role: user`；assistant 内容即使命中同一关键词也不出现在结果中。
- 支持 conversation filter、分页 load more、loading、empty、error/retry 和快速查询切换。
- 空白查询不调用 service；查询或 workspace 改变时，迟到的成功/失败不得覆盖当前状态。
- 点击结果必须通过 locator 加载包含目标消息的 Mock segment；目标可以不在当前已加载 segment 中。
- 主工作区使用 plain-text locator surface 展示 loaded segment，滚动到目标并短暂高亮，同时通过 live region 宣布定位结果。
- 搜索面板由 AppHeader 搜索按钮打开/关闭，使用稳定宽度、键盘可操作控件和不会溢出的 snippet/title。
- 复用 C01 conversation IDs/fixture context 与共享 `ScenarioRuntime`；不新增 Rust FTS、数据库迁移或真实 Chat renderer。

## Acceptance Criteria

- [x] user/assistant 同词 fixture 搜索只返回 user message，并保留正确 conversation title、snippet range 与 locator。
- [x] 空查询不调用 service；快速输入、切换 filter 或 workspace 后不显示迟到结果/错误。
- [x] conversation filter 只返回目标会话结果，cursor 分页无重复且 load more 保留已有结果。
- [x] search/load-segment 错误可重试，当前 conversation catalog、Pipeline 和 Workspace 状态不被清空。
- [x] 点击未加载消息结果后，locator 加载包含目标及上下文的 segment，并将目标设置为 active conversation。
- [x] 目标原消息滚动进入视图、短暂高亮并产生可断言的 `aria-live` 反馈；关闭定位 surface 可返回 welcome state。
- [x] 搜索面板支持键盘输入、关闭、filter、retry、load more 和结果选择；长 snippet/title 不溢出。
- [x] service/controller/panel/locator/AppShell 测试通过，`pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。

## Out of Scope

- Rust history store、SQLite FTS、IPC DTO/mapper 或真实搜索索引。
- C03 Markdown/code/image/tool-call Chat timeline rendering。
- C05 streaming/thinking/usage，C06 tool approval，C07 compaction/checkpoint。
- 搜索 assistant/system/tool 消息或跨 workspace 全局搜索。

## Final Main Commit

`feat(frontend): add mock history search and navigation`
