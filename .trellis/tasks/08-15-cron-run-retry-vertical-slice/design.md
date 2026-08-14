# Cron Run And Retry Vertical Slice — Design (Task 7.2.1)

## 边界与目标

把 `cronRuns` 槽从 Mock-only 换成真实 Tauri 后端: 持久化 run 历史 + 模拟执行/重试。`handoff`(7.2.2)与 IPC reset 有意 unavailable;执行保持 simulated(host/network/model disabled)。

## 数据模型与持久化

- config migration 014(与 cron_task 同库,保证跨 store 事务): `cron_run_history_state`(singleton historyRevision)+ `cron_run` 行表(logs/result/failure/handoff 存 JSON;handoff 预留恒 NULL)。seed 与 `cronRunFixtures.ts` 相同的 3 条 fixture run。
- **故意不建 FK 到 cron_task**(Mock 删 task 保留 run 历史);run 完成对有限任务的消费(remainingRuns−1 / 耗尽 disable / nextRunAt 重算)与 run 写入在同一 config 事务内,复用 cron_task 的 pub(crate) 助手。

## 并发与执行语义

- 双乐观锁: expectedCatalogRevision + expectedTaskRevision(只校验不 bump);stale → typed Validation error。
- run/retry 为同步命令、单事务: 取消 = 整体回滚(测试锁定),shutdown/重启 = 历史完整、无幻影重执行(重开测试锁定)。
- 模拟结果与 `projectCronRunOutcome` **逐字一致**(bash exitCode 0 / http 503 SIMULATED_HTTP_FAILURE retryable / prompt handoffAvailable);duration 规则与 Mock 一致(run=18,retry 24/22 由 originalRunId UTF-16 奇偶)。
- retry 仅 failed+retryable 同 task run,attempt=MAX+1,retryOf 链;filter(taskId?,status?)与排序按 domain 快照校验。

## TS 侧

- 3 命令 + DTO + mapper(unknown 运行时校验)+ TauriCronRunService(closed projection/redaction;handoff/reset → unsupported);capabilities 域扩宽(adapter mock-scenario|tauri、persistence session-only|config)。
- feature key `cronRuns` 默认 tauri,Mock fallback 保留;UI 运行历史头部按 persistence 区分文案。

## 已知限制

- 模拟 run 使用单一时间戳(started_at == completed_at),duration 与 Mock 一致(18/24/22)即契约满足。
- Rust 快照排序用字节序 vs TS localeCompare(ASCII 域等价)。
