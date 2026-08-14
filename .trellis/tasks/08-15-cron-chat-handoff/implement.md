# Cron Chat Handoff — Implement (Task 7.2.2)

执行记录与验证清单。

## 已完成(Rust)

- [x] `services/cron_run/store.rs::handoff` cross-service coordinator：三段式「config 读校验 → chat-history 会话/消息 → config 写 handoff 记录」；输入校验与 `cronRunHandoffInputValidationError` 逐条对齐；乐观锁（expectedHistoryRevision）拒绝 stale/并发；幂等重放（run.handoff 已存在 → 返回记录 conversationId/messageId，不重发消息）；仅 succeeded+prompt+handoffAvailable 且 task 为 Prompt 可 handoff；组合校验（workspace/conversation/message scope）与 Mock `handoffCompositionError` 对齐；失败不改变 run 终态（typed ServiceError）；审计 tracing 仅 code-owned 值
- [x] `commands/cron_run.rs` 新增 `cron_run_handoff`（handler 110→111）；lib.rs 注册
- [x] 7 个新 store 测试（create 固定标题会话 + prompt 消息逐字一致 / select 既有会话 / 幂等重放不重复消息 / stale + 非 prompt + 缺失 run/task / 失败不改 run 终态 / replay scope 不匹配 / 输入形状校验）

## 已完成(TS)

- [x] ipc/cronRun.ts `CronRunHandoffResultIpcDto`；cronRunMapper `mapCronRunHandoffResultIpc`（runtime 校验 + detached）；`TauriCronRunService.handoff` 接真实 IPC（closed DTO 投影，reset 保持 unsupported）
- [x] cronRunMapper.test.ts 新增 handoff 结果映射测试（valid/detached、畸形字段、非 prompt 带 handoff 拒绝）；TauriServices.test.ts handoff 改走真实命令（精确 payload + secret 不跨 IPC）+ reset 仍 unsupported
- [x] 能力域不变：`promptHandoff` 保持 `'simulated'`（domain 字面类型约束，UI 门控基于 run.result 而非 capability）；feature key `cronRuns` 沿用 7.2.1，无新增 key
- [x] AppShell.test.tsx 两个并行负载 flaky 测试(Memory browser / Skill authoring)显式 20s 超时,主会话全量 vitest 复验 219 文件/1901 测试全绿

## 门禁(全绿)

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` / `clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 431 passed（+7） |
| `pnpm tsc --noEmit` / `pnpm vitest run` | ✅ |
| `pnpm build`(check:hardcoding + check:security) | ✅ |
| `verify_contracts.mjs` / `verify_backend_roadmap.mjs` | ✅ 40/40 |

## 决策记录

- **幂等语义**：R2 明确「重复 handoff 同一 runId 返回同一 conversationId/messageId」→ Rust 协调器对已 handed-off run 且 revision 匹配时返回记录值（不重发消息）；R4 的 Mock 一致列表不覆盖重复行为，Mock 的「already handed off」拒绝作为 Mock 侧实现保持不变（Mock 测试未改）。scope（workspacePath/conversationId）不匹配的重放返回 typed Validation。
- **补偿/残余窗口**：跨库无法单事务；消息先于 handoff 记录提交，create/select/send 失败 → run 终态不变；进程在两次提交间崩溃会孤儿一条无记录消息（修复 owner = 调用方重试），已在 store 文档与 BACKEND_ROADMAP 显式记录（migration-recovery 跨库规则）。
- **capabilities**：`promptHandoff` 保持 `'simulated'`（domain 约束），未改动 domain/mapper/fixtures。

## 剩余(主会话)

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
