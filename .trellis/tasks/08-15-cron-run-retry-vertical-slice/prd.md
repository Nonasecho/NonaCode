# Cron Run And Retry Vertical Slice (Task 7.2.1)

## Goal

实现可恢复的手动/调度运行与重试历史,把 `cronRuns` 槽从 Mock-only 换成真实 Tauri 后端。契约 `load` / `run` / `retry` / `reset`(`handoff` 属 Task 7.2.2,不在本任务)。

## Requirements

- **R1**: run store 持久化(chat-history 或 config 库由实现按归属决定,新 migration): 每 run 行(id/task_id/task_revision/attempt/trigger/retry_of/status/started_at/completed_at/duration_ms/logs_json/result_json/failure_json/handoff 预留)+ historyRevision;与 TS domain `src/domain/cronRun.ts` 完全对齐(状态 succeeded/failed、trigger manual/retry、日志三级、bounds logMessage 240/logs 20/resultSummary 240/failureMessage 240、failure code SIMULATED_HTTP_FAILURE、retryable)。
- **R2**: 双乐观锁: run 关联 cron task 的 expectedCatalogRevision + expectedTaskRevision(与 7.1.1 cron_task 表联动);stale → typed error。
- **R3**: run 执行语义与 Mock 一致(hostExecution/networkAccess/modelExecution 均 disabled,执行是模拟的): bash/http/prompt 三种 kind 的 simulated 结果(bash exitCode 0、http statusCode 503、prompt handoffAvailable)、失败注入语义、duration、日志序、attempt/retryOf 链。
- **R4**: restart recovery: run 状态持久化,重启后历史可恢复、不重复执行(幂等边界测试锁定)。
- **R5**: retry policy 与 Mock 一致(仅 failed 可 retry、attempt 递增、retryOf 链、trigger='retry');history filter(load(taskId, status))过滤正确。
- **R6**: 取消/shutdown 语义: 进程内 run 队列的取消/关停行为有测试覆盖(不要求真实信号,与 Mock/调度器边界一致即可)。
- **R7**: TS 侧: 4 个命令(cron_run_load/run/retry + reset 边界)、IPC DTO + mapper(runtime 校验)、TauriCronRunService(closed projection/redaction);feature key `cronRuns` 路由;Mock fallback 保留;capabilities 域按 7.1.1 模式扩宽(adapter/persistence 等真实变体,execution/logs/results/retry/promptHandoff 保持 simulated/disabled 语义)。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 7.2.1 标记完成,服务矩阵 `cronRuns` → IPC complete

## 不在范围

- handoff(Task 7.2.2)、真实 host/network/model 执行
