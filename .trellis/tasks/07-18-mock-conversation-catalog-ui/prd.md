# Mock Conversation Catalog Flows

## Goal

为单工作空间桌面 Shell 建立可替换的 typed Conversation Catalog contract、确定性 Mock adapter 和完整目录交互，作为历史搜索与 Chat 时间线的稳定上游。

## Requirements

- 定义 camelCase conversation summary、catalog result、mutation input 和稳定错误状态；展示组件不得持有 transport/SQLite shape。
- 定义 `ConversationCatalogService`，覆盖 list/select/create/rename/delete/pin/share 状态和分页加载；本任务只提供 Mock implementation。
- 每个 workspace 拥有隔离的 conversation catalog 与 active conversation；切换 workspace 不串状态。
- 列表明确展示 pinned、unread、updated time、share 状态和 loading/empty/error/more 状态，并保持三栏工作台布局。
- 重命名、删除、固定和分享必须通过可测试交互触发；删除 active conversation 后选择确定性的 fallback。
- 通过 `ScenarioRuntime` 提供固定时钟、ID、delay、错误注入、事件记录和 reset；不得在组件中 inline 构造业务 fixture。
- 快速切换 workspace 或选择会话时丢弃迟到结果，不覆盖当前目录/选中状态。
- 保留现有 Workspace 与 Pipeline typed adapter 行为；不引入 Rust command、数据库迁移或真实分享网络请求。

## Acceptance Criteria

- [x] 首次加载、空目录、成功、错误/重试和加载更多场景均有确定性测试。
- [x] create、rename、delete、pin/unpin、share enable/disable 均更新 typed catalog，并记录可断言的 runtime event。
- [x] pinned 会话稳定排序在未 pinned 会话之前，同组内按 `updatedAt` 降序；reset 后恢复原始 fixture 和顺序。
- [x] 不同 workspace 的目录、active conversation 和 mutation 完全隔离；迟到 list/select 结果不会覆盖当前 workspace。
- [x] 删除 active conversation 后选中排序后的第一项；无剩余项时进入明确 empty state。
- [x] mutation 失败保留原数据并显示可重试错误；当前 Chat/Workspace/Pipeline 表面不回归。
- [x] Conversation Catalog UI 可用键盘操作，动态标题不溢出，状态变化具有可访问名称或 live feedback。
- [x] contract、Mock service、controller 和组件测试通过，`pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。

## Out of Scope

- Rust history store、FTS、IPC mapper 或数据库 schema。
- C02 搜索、snippet、message locator 和高亮导航。
- C03 消息时间线、Markdown 渲染和 streaming。
- 真实分享 URL、权限或远端同步。

## Final Main Commit

`feat(frontend): add mock conversation catalog flows`
