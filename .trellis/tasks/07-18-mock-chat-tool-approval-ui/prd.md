# Mock chat tool approval and queue flows

## Goal

在 C05 assistant response lifecycle 中加入可见、可审批、可拒绝并产生确定性结果的 Mock tool call，同时允许用户在当前 turn 活跃时把后续 turn 加入会话内 FIFO 队列，让 transcript、composer、approval 和 canonical Mock state 在 workspace/conversation 切换及迟到事件下保持一致。

## Background

- C04 已负责 user-message acceptance 和 composer context；C05 已负责 assistant thinking/content/usage、stop、failure、same-slot retry 与 scope/epoch 隔离。
- Approved roadmap 将 tool calls、逐次审批、tool result 和 turn queue 归属 C06；context budget/compaction 属于 C07。
- S02 才拥有持久 system-tool 设置、能力说明和权限；T02/M02 等后续任务才拥有真实 terminal、background job 或 MCP 执行表面。
- 当前实现继续使用 typed contracts、shared `MockChatMessageStore`、`ScenarioRuntime` 和 fixture-driven behavior，不新增 Rust/IPC、provider SDK、数据库、联网或真实系统工具执行。

## Requirements

- 定义 camelCase tool invocation、approval decision、tool result、queue item/snapshot/action 和 service event/result DTO；React 不直接读取 fixture、Tauri payload、任意 JSON 或 provider-native tool protocol。
- Tool call 作为 assistant response snapshot 中按请求顺序排列的结构化活动，不伪造独立 transcript message。每个 call 必须关联 workspace、conversation、assistant message、run、attempt 和稳定 call ID，并包含 typed tool identity、输入字段、审批原因与时间戳。
- C05 默认与 failure fixtures 保持原行为。精确 fixture prompt `演示 tool approval 与结果` 进入可批准/拒绝的成功计划；`演示 tool execution 失败` 在批准后进入确定性 tool-result failure 计划。
- 同一 run 一次最多存在一个未决 approval。需要审批的调用进入 `awaitingApproval`，暂停后续 assistant/tool events，但保留已发布 thinking/content/usage；其他 scope 的 run 不受影响。
- 用户可对当前 scope、当前 run/attempt 的 pending call 执行一次 approve 或 reject。重复决定、过期 call、跨 scope call、旧 run/attempt call 和迟到 success/failure 必须被 controller/service 拒绝或丢弃。
- Approve 只触发确定性 Mock execution；result 覆盖 succeeded 和 failed，保留 structured summary/output/error/duration。Reject 产生 rejected/denied result。Tool rejection 或 execution failure 由 assistant 用 fixture 内容解释并正常完成，不伪造成 tool success、transport failure 或 assistant failure。
- Tool call 状态至少覆盖 awaitingApproval、approved、rejected、running、succeeded、failed 和 cancelled；只有合法单向转换可替换 snapshot，call identity、顺序、input 和 owning run/attempt 不得变化。
- Transcript 在 thinking 与 assistant content 之间显示 tool name、typed input preview、approval reason、状态、result/error 和 accessible approve/reject actions。长 input/output 必须换行或局部滚动，不扩大 transcript/root 宽度。
- Stop 在 waiting/running tool 阶段仍可用：停止 assistant 时冻结 partial response，把未决/running call 标记 cancelled，并使 approval/action 失效；stop 后不得追加 tool result 或 assistant content。
- Retry stopped/failed assistant 时继续复用 C05 message ID/sequence，递增 attempt/run，清空旧 attempt 的 tool activities，并为新 attempt 生成新 call ID；旧 approval 不得影响新 attempt。
- 当前 scope 有 active response、pending approval 或 tool execution 时，composer 仍允许编辑 content/context，并把提交转换为 queued turn，而不是直接写入 transcript 或并发启动第二个 response；stop 保留为独立 action。
- 每个 queued turn 必须快照 trimmed content 和经 C04 同一规则 canonicalize 的 accepted context，拥有稳定 queue ID、FIFO position、status、timestamps 和 optional error。排队成功后清空该 scope draft/attachments，保留 cwd/model/mode。
- Queue 严格 FIFO；已排队内容/context 不可编辑、不可排序，只允许查看和移除 queued/blocked 项。Pending queue item 不占用 transcript sequence，也不进入 C02 search；只有 C04 真正接受后才成为 user message。
- Queue service/controller 覆盖 enqueue、list、remove、pause/resume 和单项 consume。Consume 必须先 claim head，再调用 C04 send，send 成功后才从 queue 移除并启动 C05/C06 lifecycle；send 失败时 head 保留为 blocked、scope queue 暂停并显示可重试错误。
- Assistant completed、failed 或 tool rejected/failed 后，只要 queue 未暂停就自动消费下一项。用户显式 stop 后暂停并保留当前 scope queue，不自动启动下一项；用户必须显式恢复。移除最后一项不改变 paused state。
- Queue consumption 的 canonical send/stream work 在 scope 切换后仍可安全完成；旧 scope 的 UI update/success/failure 必须被 epoch guard 丢弃。回到旧 scope 时从 approval/queue/message canonical state 恢复 active call、paused state 和剩余 items。
- Queue、approval 与 tool execution 的所有 ID、时间、delay、event/error 行为由共享 `ScenarioRuntime` 和 typed fixtures 决定；UI 不根据 wall clock、字符串或数组位置猜测业务状态。
- C02 user-only search 仍只索引已经进入 transcript 的 user message；pending queue item、tool input/result 和 assistant tool metadata 均不进入搜索结果。
- UI 在 1440x900 与 1024x768 保持 transcript、bounded queue tray、composer 和 approval controls 可见，root horizontal overflow 为零，最后消息可完整滚动到 composer/queue tray 上方。

## Acceptance Criteria

- [x] Domain/store/service 对 tool requested、awaiting approval、approved、rejected、running、succeeded、failed、cancelled、stop、retry 和 reset 有确定性测试。
- [x] Approval/controller 对 active scope、call/message/run/attempt identity、legal transition、duplicate decision、replacement epoch 及迟到 success/failure 有测试。
- [x] Queue service/controller 对 canonical snapshot enqueue、strict FIFO list/claim/consume、remove、blocked failure、stop-pause/resume、scope isolation、stale canonical completion 和 reset 有测试。
- [x] Transcript UI 覆盖 pending approval、approved/running、success/failure/rejected/cancelled result、long input/output 和 accessible approve/reject controls。
- [x] Composer 在 active response 中可编辑并排队后续 turn，同时保留 stop；queue tray 显示 immutable FIFO items、blocked/paused 状态、remove 和 resume controls。
- [x] Approved/rejected tool call 在同一 assistant run 恢复并完成；tool failure 以 failed result 加 assistant explanation 完成；stop/retry 不接受旧 call 的迟到事件。
- [x] Queue head 只有 C04 send 成功后才消失并进入 transcript/search；send failure 不丢 item，scope switch 不重复发送或把旧状态注入新 scope。
- [x] C02 user-only search、C03 rich rendering、C04 context validation/draft behavior 和 C05 stop/failure/retry/multi-scope behavior 全部回归通过。
- [x] 1440x900 与 1024x768 浏览器验收无 root overflow、approval/queue/composer overlap 或最后消息遮挡。
- [ ] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check`、task validation 和 master regression 全部通过。

## Out of Scope

- 持久 allow-always/deny policy、system tool catalog/settings、Hooks 或权限管理（S02）。
- 真实 shell/terminal/background job、filesystem write、network fetch、MCP server/tool 或 credential execution（T02/M02/后端 Adapter）。
- C07 context budget、compaction、summary、checkpoint 或 queue token estimation。
- A05 agent/subagent identity/delegation、A07 message bus/Todo/worktree/apply policy。
- Queue item editing/reordering、批量 clear、优先级、scheduled send、跨 conversation move 或跨 session persistence。
- Provider-native tool protocol、Rust IPC、数据库 persistence 或 Remote WebUI parity。
