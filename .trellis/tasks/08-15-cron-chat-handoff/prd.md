# Cron Chat Handoff (Task 7.2.2)

## Goal

把 cron run(prompt 类)结果幂等交接到现有或新建会话,把 `cronRuns` 契约的 `handoff` 方法落地为真实后端跨服务协调。

## Requirements

- **R1**: cross-service coordinator: handoff 事务内完成「run 校验 → conversation create/select(conversationCatalog 后端)→ 消息发送(chatComposer 后端)→ run.handoff 记录写入」;依赖 Task 1.4.1(conversation)、5.1.1(composer)、7.2.1(run history,config 库)。
- **R2**: 幂等: 重复 handoff 同一 runId 返回同一 conversationId/messageId,不重复发送消息(以 run.handoff 已存在为幂等键;expectedHistoryRevision 乐观锁拒绝并发/stale)。
- **R3**: create/select/send 任一失败不改变 run 终态: run 状态/history/handoff 均不变,typed error 返回(补偿语义;跨库操作按既有约定补偿/可重试,参考 migration-recovery 的跨库协调规则)。
- **R4**: 语义与 Mock 一致: 仅 prompt-kind 且 result.handoffAvailable 的 succeeded run 可 handoff;conversationId=null → 新建会话,非 null → 选择既有会话;消息内容派生与 Mock 逐字一致;result 含 workspacePath/conversationId/messageId。
- **R5**: 结果可追溯: run.handoff(workspacePath/conversationId/messageId/acceptedAt)持久化 + 审计日志(仅 code-owned 值)。
- **R6**: TS 侧: 命令 `cron_run_handoff` + IPC DTO + mapper(runtime 校验)+ TauriCronRunService.handoff 接真实 IPC(reset 保持 unsupported);capabilities 域若需(与 7.1.1/7.2.1 模式一致,promptHandoff 真实化判定由实现按 domain 约束决定);feature key/接线沿用 7.2.1。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 7.2.2 标记完成,服务矩阵无新增(仍归 cronRuns 行)

## 不在范围

- 真实消息投递/通知、cron 调度执行(仍 simulated)
