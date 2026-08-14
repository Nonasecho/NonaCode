# Cron Chat Handoff — Design (Task 7.2.2)

## 边界与目标

把 `cronRuns.handoff` 落地为真实跨服务协调: run 结果(prompt 类)幂等交接到现有或新建会话。真实消息投递/调度执行仍不在范围(execution simulated)。

## 协调流程(cross-service coordinator)

三段式,跨两个数据库(config + chat-history,无跨库事务,按 migration-recovery 的"写序 + 幂等键 + 补偿"规则):
1. **config 读**: 输入校验 → expectedHistoryRevision 乐观锁 → 载入 run;已 handoff 的 run 走幂等 replay(返回已记录的 conversationId/messageId,不重发);否则须 succeeded + prompt kind + result.handoffAvailable。
2. **chat-history**: conversation create(固定标题 'Cron Prompt handoff')或 select;composer loadConfiguration + sendMessage;scope/composition 校验镜像 Mock(workspace/conversation/message scope、role=user、content==prompt)。
3. **config 写**: 事务内重断言 history revision → 持久化 run.handoff(workspacePath/conversationId/messageId/acceptedAt)→ bump historyRevision → 返回 run/history/taskSnapshot + receipt。

## 幂等与补偿

- 幂等键 = run.handoff 已存在 → replay 返回同一 ID,不重复消息(与 Mock 的"already handed off"拒绝是有意差异,冻结任务书指定)。
- create/select/send 任一失败发生在 config 写之前 → run/终态/history 不变,typed error。
- 跨库崩溃窗口(消息已提交但 handoff 未写)可能孤儿一条消息;修复方式为调用方重试(replay 补写记录),与 Mock 顺序一致,已记录为已知限制。

## 审计与安全

- tracing 仅 code-owned 值(target/operation/status);用户文本、workspace 路径、prompt 不落日志。
- TS 侧 closed DTO 投影 + code-owned 错误消息;`reset` 保持 unsupported。

## 能力与接线

- `promptHandoff` capability 保持 'simulated'(domain 字面量约束;UI 门控用 run.result 而非 capability);无新 feature key(沿用 cronRuns)。
- 无新 migration: `handoff_json` 在 config 014 已预留。
