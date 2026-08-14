# Terminal And Background Job Supervisor (Task 9.1.1)

## Goal

用同一 process supervisor 实现交互终端与后台 job,把 `terminal` 与 `backgroundJobs` 两个槽从 Mock-only 换成真实 Tauri 后端。Terminal 契约: getCapabilities/loadSessions/createSession/submitInput/resizeSession/stopSession/closeSession;BackgroundJob: getCapabilities/loadJobs/startJob/stopJob。

## Requirements

- **R1**: 共享 process supervisor 归属与边界由实现按仓库现实与 security-capability-gate 决定并在 design.md 记录理由: enforcement 的 evaluate_process 目前恒 deny("denied until the terminal gate is enabled")——实现必须决定「本任务是否/如何开启 terminal gate」或选择确定性模拟边界;无论哪种,必须与 6.2.1 enforcement、rust-structure 的 supervisor 约定一致,capabilities 如实投影。
- **R2**: 状态机与 domain `src/domain/terminalJobs.ts`(755 行,完整阅读)逐一致: session(running/exited/failed)、job(running/succeeded/failed/stopped)、revision 乐观锁、bounds(workspace ≤4096、sessions ≤12、job ≤50、output ≤500 行、text ≤2000、command ≤512、columns 40-240、rows 10-80、UTF-16)。
- **R3**: policy + cwd/env validation: workspace 路径规范、命令/环境校验与 Mock 逐一致;stop/close 区分(stop 保留会话与状态,close 移除会话)。
- **R4**: I/O backpressure、resize、log limits 有测试覆盖;shutdown child cleanup(应用退出清理子进程,单测锁定)。
- **R5**: 命令(terminal_* 6 个 + background_job_* 3 个 + capabilities 静态)+ IPC DTO + mapper(runtime 校验)+ TauriTerminalService/TauriBackgroundJobService;feature key `terminal`/`backgroundJobs` 路由;Mock fallback 保留;capabilities 域扩宽(adapter/persistence 等真实变体,hostExecution/execution 按 R1 决策如实)。
- **R6**: 文档与 Roadmap 更新(9.1.1 已完成;矩阵 terminal/backgroundJobs → 如实状态;"下一步" → 9.2.1);design/implement 补齐。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 9.1.1 标记完成,服务矩阵 terminal/backgroundJobs 行如实更新

## 不在范围

- tunnel(9.2.1)、system tool settings(9.3.1)、真实 tool 执行面
