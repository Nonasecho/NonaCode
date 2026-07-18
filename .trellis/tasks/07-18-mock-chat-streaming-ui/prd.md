# Mock chat streaming and thinking states

## Goal

在 C04 接受 user message 后自动启动一个可停止、可失败并可重试的确定性 Mock assistant response，使用户在 C03 transcript 中看到 thinking、逐段正文、usage 与明确终态，同时保持 workspace/conversation 竞态隔离。

## Background

- C03 已提供 canonical transcript、富文本 renderer 与分页；C04 已提供 shared `MockChatMessageStore`、non-streaming user send、composer context 与 transcript refresh。
- C05 只拥有 assistant response lifecycle。C06 才拥有 tool/system messages、审批、turn queue；C07 才拥有 context budget、compaction、summary 与 checkpoint。
- 当前没有真实 provider/model streaming、Rust command、SSE/WebSocket 或数据库写入；本任务继续使用 `ScenarioRuntime` 与 typed Mock fixtures。

## Requirements

- 定义 camelCase assistant response/run/usage/thinking/status/event DTO，以及可替换的 streaming service contract；React 不直接读取 fixture、Tauri 或 transport 数据。
- C04 成功发送 user message 后，当前 scope 自动启动一个 assistant response；response 必须关联 workspace、conversation、触发它的 user message、selected model/mode 和 scope-local assistant message identity。
- 通过 typed fixture 提供确定性 thinking chunks、content chunks、usage 与 terminal outcome；所有 ID、时间、delay、error/event 行为继续由共享 `ScenarioRuntime` 驱动。
- Transcript 显示 pending/streaming thinking、逐段正文、completed/stopped/failed 状态和 usage；thinking 在 streaming 时展开，终态后可折叠/展开。
- Usage 至少包含 input/output/total token 与 elapsed duration；只显示已发布的 typed snapshot，不在 JSX 中推算 provider 账单或真实 tokenization。
- Active response 期间 C04 composer 不允许发送第二个 turn，发送按钮切换为可访问的停止操作；turn queue 延期到 C06。
- Stop 保留已产生的 thinking/content/usage snapshot，进入 `stopped` 终态，并显示 response retry；停止不得追加 tool/system message 或伪造 completed。
- Runtime failure 保留 partial snapshot，进入 `failed` 终态并显示稳定错误与 response retry；不得清除已发送 user message、其他 transcript 内容或 Pipeline/workspace 状态。
- Retry 只允许作用于当前 scope 中 terminal stopped/failed response；重试期间禁止重复 retry/stop，并继续遵守 controller epoch 与 scope stale-result guard。
- Retry 复用原 assistant message ID、sequence 与 user-message association，清空旧 partial thinking/content/error、递增 `attempt` 并生成新 `runId`；旧 partial attempt 不作为第二条 transcript message 保留。
- Usage 随 typed stream snapshot 渐进更新；terminal snapshot 固化 input/output/total token 与 elapsed duration。UI 不自行估算 token 或时间。
- Workspace/conversation 切换必须使旧 streaming event、stop success/failure 和 retry success/failure失效；回到旧 scope 时从 canonical Mock state 读取其终态/partial response，不把旧 live event 注入新 scope。
- C02 user-only search 结果与 pre-send `adapter` baseline 保持不变；assistant thinking/content 不进入 user search eligibility。
- UI 在 1440x900 与 1024x768 中保持 transcript/composer 可见、长 thinking/content 局部换行或滚动、root horizontal overflow 为零，并让最后 streaming/terminal message 完整滚动到 composer 上方。

## Acceptance Criteria

- [x] Streaming domain/service/store 对 started、thinking delta、content delta、usage、completed、stopped、failed、retry 和 reset 有确定性测试。
- [x] Controller 对 active scope、event/output validation、replacement request、stop/retry delegation 及 workspace/conversation stale success/failure 有测试。
- [x] Transcript UI 覆盖 pending、thinking expand/collapse、content streaming、usage、completed、stopped、failed、stop 与 retry accessible controls。
- [x] C04 send 自动启动 assistant response；active response 锁定第二次 send 并把 send button 切换为 stop，terminal state 恢复 composer。
- [x] Stop/failed 保留 partial response；retry 复用 message slot、递增 attempt、重置 partial snapshot 并最终 completed。
- [x] 切换 conversation/workspace 时 draft/context、live response、terminal response 与迟到 event/error 不串线。
- [x] C02 搜索仍只返回 user message，C03 rich rendering、C04 composer/Pipeline 分离、Workspace/Conversation regressions 通过。
- [x] 1440x900 与 1024x768 浏览器验收无 root overflow、thinking/usage/control overlap 或最后消息遮挡。
- [ ] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check`、task validation 和 master regression 全部通过。

## Out of Scope

- C06 tool/system messages、tool approval/result、turn queue、system tools 与联网执行。
- C07 context budget、compaction、summary、checkpoint 与 context reset。
- 真实 provider SDK、tokenizer、计费、credentials、SSE/WebSocket、Rust IPC、数据库或远程 send。
- Regenerate completed response、编辑 user message、分支对话、多候选 response、旧 attempt 审计历史或跨 session persistence。
