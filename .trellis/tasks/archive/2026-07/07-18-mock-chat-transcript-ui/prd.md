# Mock Rich Chat Transcript

## Goal

为当前 workspace 与 active conversation 提供可替换的只读 Chat transcript contract、确定性 Mock 历史分页和安全的富文本消息渲染，使用户能够查看真实形态的对话内容，并让 C02 历史定位复用同一消息真源与渲染表面。

## Background

- C01 已提供 workspace-scoped conversation catalog 与 active conversation；C02 已提供 user-only history search 和精确 message locator。
- C02 的 `HistoryMessage` fixture 当前是消息内容真源，但 locator surface 暂时只显示 plain text。C03 必须建立 canonical Chat fixture，再由它投影 C02 搜索数据，避免两套消息身份、sequence 或内容漂移。
- 路线图将 composer/context、streaming、tool approval 和 compaction 拆分为 C04-C07；本任务只交付可独立验收的只读 transcript。

## Requirements

- 定义 camelCase Chat message、role、transcript query/page/cursor DTO 和 `ChatTranscriptService.listMessages()`；UI 不接触 IPC、数据库或 Rust shape。
- transcript 严格限定 `workspacePath + conversationId`；无 cursor 时返回最新一页并按 sequence 正序展示，opaque older cursor 分页不得重复或跨会话泄漏。
- canonical typed Chat fixture 保留 C02 已发布的 message IDs、sequence、conversation/workspace 归属和 `/mock/workspace` 内六条 `adapter` user 搜索结果；`historySearchFixtures.ts` 只从 canonical fixture 投影 searchable messages。
- Mock transcript 通过共享 `ScenarioRuntime` 注入 delay、error 和 event log；验证空 scope、limit、cursor，并返回克隆后的 domain data。
- active conversation 切换后加载对应 transcript；支持 initial loading、empty、error/retry、older loading、older error/retry 和 load older，旧页失败时保留当前已渲染消息。
- workspace/conversation 或请求代次变化后，迟到的成功与失败都不得覆盖当前 transcript；分页合并必须拒绝 scope 不匹配、重复或乱序数据。
- assistant 与 user 消息使用一致的稳定布局，长文本/长单词/宽代码/表格/公式/图表/图片不能撑破主内容区；状态变化不得导致工具栏或 transcript 宽度跳动。
- 使用成熟库渲染 CommonMark/GFM、代码块、KaTeX 和 Mermaid；不手写 Markdown、数学或图表 parser。
- Markdown 原始 HTML 不执行；危险 URL scheme 不生成可点击链接或可加载图片；外链使用 `noopener noreferrer`，图片提供 alt、lazy loading 和受约束尺寸。
- C02 locator segment 改用同一富文本消息 renderer，继续保留 target scroll、短暂高亮、`data-message-id` 与 `aria-live` 定位反馈。
- AppShell 仅通过 typed service/controller 组合 transcript；没有 active conversation 时保留 welcome，已有会话显示 transcript，现有 Workspace、Conversation、History Search、Pipeline 与 composer 行为保持可用。

## Acceptance Criteria

- [x] Mock service 对最新页、两页 older cursor progression、空会话、非法 input/cursor、错误注入、event log 和 workspace/conversation isolation 有测试，分页消息无重复且按 sequence 正序。
- [x] C02 search fixtures 由 canonical Chat fixture 投影；既有 locator IDs/sequence 保持稳定，`/mock/workspace` 搜索 `adapter` 仍恰好返回六条 user message，assistant 命中不占分页槽位。
- [x] 快速切换 conversation/workspace 或重试后，旧请求的成功/失败均不改变当前 transcript；older page 失败保留已加载消息并可重试。
- [x] active Mock conversation 展示 user/assistant 时间线并能向前加载旧消息；新建空会话展示 empty state，initial/older error 都有明确 retry 操作。
- [x] fixture 中的 GFM 表格/任务列表、fenced code、inline/block math、Mermaid、bitmap image 和安全链接都可见；危险链接/图片 URL 与 raw HTML 不执行。
- [x] 富文本 renderer 和 locator surface 共享消息渲染路径；从 C02 搜索定位后，目标消息仍滚动、高亮并产生可断言的 live feedback。
- [x] 1440x900 与 1024x768 Mock 页面无空白 canvas、重叠或横向页面溢出，宽内容只在自己的受限容器内滚动/换行。
- [x] service/controller/renderer/panel/AppShell 回归测试通过，`pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 和 task validation 全部通过。

## Out of Scope

- C04 composer、send、工作目录、模型、模式、附件或 clipboard/copy-code port。
- C05 streaming、thinking、token usage、stop、regenerate/retry-response。
- C06 tool calls、approval、tool result、turn queue 或 system/tool message UI。
- C07 context budget、compaction、summary 或 checkpoint。
- Rust Chat store、IPC command/mapper、持久化、网络图片代理或真实 Tauri Chat adapter。
- 执行 Markdown raw HTML、任意脚本、任意 Mermaid click callback 或不可信外部资源权限扩展。

## Final Main Commit

`feat(frontend): add mock rich chat transcript`

Required trailer: `Task-Id: C03`
