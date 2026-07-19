# Mock chat context compaction flows

## Goal

在现有 C03-C06 Chat 主流程中加入可见、确定性、可手动重试的 Mock context budget 与 history compaction，使用户能理解当前上下文占用、下一次自动压缩的原因、压缩后保留的摘要/checkpoint，以及 memory/skills 等注入源的状态，同时保证完整 transcript/search、tool approval 和 FIFO queue 不被破坏。

## Background

- C03 的 `MockChatMessageStore` 是 transcript 与 C02 user-only search 的完整 canonical 历史；C05/C06 只替换 assistant snapshot，并已处理 stop/retry/tool/queue 与 scope epoch。
- Approved inventory 将 token 使用、history compaction、checkpoint 和 memory/skills 注入状态归属 C07；真实 Memory/Skills 管理分别属于 Y/K 任务。
- 当前没有真实 provider context window、tokenizer、Rust/IPC、数据库或持久 checkpoint。本任务继续使用 typed contracts、共享 message/queue state、`ScenarioRuntime` 和 fixture-owned token projections。
- C06 明确把 queue token projection 延期到 C07；pending queue 仍不进入 transcript/search 或已使用上下文。

## Requirements

- 定义 camelCase context budget、source contribution/injection、compaction request/update/result、checkpoint 和 scope-state DTO；React 不读取任意 JSON、provider token payload、fixture 或 transport shape。
- 每个 workspace/conversation 拥有独立 canonical context state，包括 context generation、max/used/remaining/reserved tokens、warning/critical thresholds、status、source breakdown、projected queued tokens、automatic-compaction pending 状态和 recent checkpoints。
- Token 数字、threshold、source contribution、queue estimate、summary/facts、checkpoint ID/time/delay/error 全部由 typed fixture 与共享 `ScenarioRuntime` 决定。UI 不按字符数、消息数、wall clock 或 provider 规则猜测真实 token。
- Source breakdown 至少覆盖 system instructions、visible history、active checkpoint summary、attachments、memory 和 skills。Memory/skills 仅显示 `included | deferred | excluded` 注入状态和 fixture-owned token contribution，不提供列表/CRUD/绑定或真实注入。
- Context budget 的 `usedTokens` 只描述当前有效模型上下文；pending queue 使用独立 `projectedQueuedTokens`，不得计入已使用值。Queue item 可携带 fixture-owned estimated tokens，但在 C04 接受前仍不进入 history/search/context generation。
- 完整 `ChatMessage` 历史、message ID/sequence、C02 search eligibility 和 C03 rich content 永不因 compaction 删除、改写或重排。Compaction 只建立新的有效 context generation 与 checkpoint，并在 transcript 中投影非消息 marker。
- Checkpoint 至少包含稳定 ID、generation、manual/automatic trigger、status、compacted-through sequence、before/after tokens、summary、retained facts、source state、timestamps 和 optional error。Completed checkpoint immutable；失败保留上一个 completed generation。
- Manual compaction 只在当前 scope idle、无 pending tool approval/tool execution、无 active response 且无 sending queue head 时可启动。重复 action、跨 scope/stale request 和对 terminal checkpoint 的重复完成必须被拒绝或丢弃。
- Automatic compaction 在 budget 达到 fixture-owned critical threshold 时标记 pending，但不得打断 thinking/streaming/tool/stop/retry。它在 assistant 非 stop 终态之后、下一次 FIFO queue drain 或 composer 解锁之前执行。
- 用户显式 stop 仍优先暂停 queue；stop 终态不得隐式启动 automatic compaction 或恢复 queue。用户恢复 queue 时，如 automatic compaction pending，必须先完成 compaction，再 claim 下一项。
- Compaction success 原子替换有效 generation/budget、追加 completed checkpoint、清除 automatic pending，并允许原 queue paused 状态决定是否 drain。不得自动改变 queue item content/context/order。
- Compaction failure 进入 visible failed checkpoint/state，保留完整 history、先前 generation 和 queue items；自动 drain 保持阻塞，用户可在 idle scope 重试。失败不得伪造 after-token savings 或 completed checkpoint。
- Exact fixture prompt `演示 context 自动压缩与 checkpoint` 在当前 assistant terminal 后把 scope 推到 critical/pending 状态，并产生确定性 automatic checkpoint；默认 C05/C06 prompt、tool success/failure/reject 和 stop 行为保持原事件顺序。
- `ChatContextController` 使用独立 list/action epochs 验证 scope、budget arithmetic、threshold ordering、generation/checkpoint transition、message boundary 与 stale success/failure。Canonical compaction 可在 scope 切换后完成，但旧 UI callback 不得进入新 scope。
- 回到旧 scope 时从 canonical context state、message store、queue 和 active run 恢复：compacting/failed/completed checkpoint、budget、approval 和 queue 状态不能互相覆盖。Compaction 与 queue drain 每个 scope 均为 single-flight。
- Composer 显示紧凑 context budget 入口；详情 UI 显示 budget bar、breakdown、memory/skills 注入状态、queued projection、manual/retry action 和 recent checkpoint。Compacting/failed 状态必须可访问且不会把业务数组硬编码到 JSX。
- Transcript 在 `compactedThroughSequence` 边界后显示 checkpoint marker/summary，但 marker 不是 `ChatMessage`、不占 sequence、不进入 search。长 summary/facts 局部换行或滚动。
- 1440x900 与 1024x768 保持 context details、transcript、queue/composer 和 tool approval 可用；root horizontal overflow 为零，最后消息/marker 可完整滚动到最大 bottom surface 上方。

## Acceptance Criteria

- [ ] Domain/service 对 budget arithmetic、threshold/status、source injection、queued projection、manual/automatic compaction、success/failure/retry/reset 和 detached snapshots 有确定性测试。
- [ ] Checkpoint transition 验证稳定 identity/generation/boundary、immutable completed state、failed rollback、single-flight 和 stale completion。
- [ ] Automatic compaction 只在非 stop terminal 后执行，并在下一次 queue claim/composer unlock 前完成；manual action 在 active/tool/sending 状态不可用。
- [ ] Stop 保留 paused queue 且不自动压缩；resume 在 pending automatic compaction 时先 compact 再 FIFO drain，queue send 不丢失或重复。
- [ ] Transcript/search 保留所有 canonical messages 与 sequence；checkpoint marker 非消息且 C02 仍只索引 accepted user messages。
- [ ] UI 覆盖 healthy/warning/critical/compacting/failed budget、source breakdown、memory/skills 状态、queued projection、manual/retry controls 和 completed checkpoint summary。
- [ ] Exact automatic-compaction fixture 与 C05/C06 default/failure/retry/tool approve/reject/failure/scope-return regressions 全部通过。
- [ ] 1440x900 与 1024x768 浏览器验收无 root overflow、context/queue/composer/tool overlap 或最后消息/checkpoint 遮挡。
- [ ] 新增七节英文 Chat context/compaction executable contract，并同步 streaming/composer/transcript/tool-queue/state specs。
- [ ] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check`、task validation 和 master regression 全部通过。

## Out of Scope

- 真实 tokenizer、provider-specific context window、billing、prompt serialization、provider SDK 或网络调用。
- 删除/归档/隐藏完整 transcript，C02 搜索裁剪，checkpoint restore/rollback/branching 或跨 conversation checkpoint merge。
- Memory/Skills 列表、搜索、CRUD、冲突、安装、绑定或真实内容注入（Y01-Y03、K01-K03）。
- 持久数据库/Rust IPC、跨 session 恢复、远程同步、Gateway/Remote WebUI parity。
- C06 queue item 编辑/排序/跨 scope move；A05 subagent context、A07 Todo/message bus、S02 system-tool policy。
