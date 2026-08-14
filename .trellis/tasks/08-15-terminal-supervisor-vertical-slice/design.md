# Terminal And Background Job Supervisor (Task 9.1.1) — Design

## 1. R1 决策：确定性模拟 process supervisor（不开 terminal gate）

**决策**：`terminal` 与 `backgroundJobs` 两个槽从 Mock-only 升级为真实 Tauri 后端，
但 process 面保持**确定性模拟**——不真实 spawn OS 进程/PTY，与 8.2.2 的
simulated lifecycle 同一边界。

**理由**（按 PRD R1 要求记录）：

1. **security-capability-gate 机制不允许开启 gate**：`security-capability-policy.json`
   的 `serviceGates.*.enabled` 恒须为 `false`（`evaluateSecurityInventory` 对
   `enabled !== false` 直接报 `invalid-service-gate`）。本任务只能在
   `implementations` 槽内把单端 Mock pin 升级为 Tauri + Mock fallback 双端 pin
   （8.2.2 对 `mcp` gate 的 `mcpServer` 槽做了同样升级），gate 本身没有 enabled 通路。
2. **6.2.1 enforcement 恒 deny**：`evaluate_process` 对 worktree preference 恒
   Deny（"denied until the terminal gate is enabled"），真实 spawn 没有授权路径。
3. **依赖 allowlist**：rustDependencies 是 exact allowlist（PTY/process 依赖
   `portable-pty` 等会触发 `rust-tauri-dependency-set` finding）。
4. **一致性与诚实投影**：与 8.2.2 相同，capabilities 如实投影
   `hostExecution=disabled`、`execution=simulated`；R4 的 "shutdown child cleanup"
   在模拟边界内由单测锁定「supervisor 从不持有 OS 子进程句柄，应用退出无需杀进程」，
   持久化状态为确定性数据行，无孤儿进程风险。

**capabilities 投影**（Mock vs Tauri）：

| 字段 | Mock | Tauri |
|---|---|---|
| adapter | `mock-scenario` | `tauri` |
| execution | `simulated` | `simulated` |
| persistence | `session-only` | `config`（config DB per-workspace aggregate） |
| hostExecution | `disabled` | `disabled` |
| scope | `workspace` | `workspace` |

## 2. 存储与状态机

- **config DB migration 018**：`terminal_jobs_workspace_state` 单表，per-workspace
  aggregate，keyed by `workspace_path_key`（复用 `services/workspace/path.rs` 的
  `workspace_path_key`，即 4.2.1/6.2.1 的路径规范：绝对路径 + 平台归一化）。
  一行存 terminal revision + jobs revision + 两个 JSON 状态块
  （`terminal_json`/`jobs_json`，seed 时与 `src/mocks/fixtures/terminalJobsFixtures.ts`
  逐字一致）。
- **共享 store**：`services/terminal_jobs/store.rs` 一个 aggregate 同时服务
  Terminal 与 BackgroundJob 两个契约（roadmap：共享一个 Mock store 的契约共享一个
  真实 aggregate/store）。terminal 与 jobs 各持独立 revision 乐观锁
  （`expectedRevision` 校验，语义 no-op 不 bump，与
  `MockTerminalJobsStore.mutateTerminal/mutateJobs` 一致）。
- **状态转移**（与 domain/Mock 逐一致）：
  - session：create→running（capacity ≤12）、submit/resize 仅 running、stop 仅
    running→exited(130)、close 任意态移除会话；session 数 ≤12、output ≤500 行、
    text ≤2000（UTF-16）、command ≤512、columns 40-240、rows 10-80。
  - job：start→running（capacity ≤50，新 job unshift 到头部）、stop 仅
    running→stopped(130)；log ≤500 行、text ≤2000、command ≤512。
  - 每次变更后镜像 domain validator（状态/时间戳序/exit 一致性/序列连续/ID 唯一）
    做全量校验，失败整体回滚（单事务原子提交）。
- **命令输入**：closed DTO，`action` 判别 + 逐 action 校验
  （`sessionId`/`input`/`columns`/`rows` Option 字段），与 domain 的 discriminated
  union 一致。workspace path 除 domain 的 trim/bounds 外，在 store 边界经
  `workspace_path_key` 做绝对路径/归一化校验（R3 policy）。
- **确定性 seed**：lazy seed，路径为 `/mock/workspace` 时插入 rich fixture
  （与 `createTerminalJobsFixture` 逐字一致），其余 workspace 空 state（revision 1）；
  `reset()`（测试边界，非 IPC）清空重 seed。
- **fixture 文案决策**：seed fixture 与 `terminalCommandRecipes` 的输出/状态转移
  逐字镜像 Mock（8.2.2 "fixture 模板逐 server 一致" 同一决策），capabilities 字段
  携带诚实投影；新变更行（create/stop/start 的 system 行）使用不含 "Mock"/"Simulated"
  前缀的中性 code-owned 文案。

## 3. Rust 结构

- `services/terminal_jobs/mod.rs` + `store.rs`（无 `runtime.rs`：模拟 supervisor 无
  长生命周期进程/流状态，按 rust-structure "runtime.rs only for long-lived
  process/stream state"）。
- `commands/terminal_jobs.rs`：11 个命令
  `terminal_get_capabilities` / `terminal_load_sessions` / `terminal_create_session` /
  `terminal_submit_input` / `terminal_resize_session` / `terminal_stop_session` /
  `terminal_close_session` / `background_job_get_capabilities` /
  `background_job_load_jobs` / `background_job_start_job` / `background_job_stop_job`，
  注册进 `tauri::generate_handler!`。
- `AppState` 增加 `terminal_jobs_store: TerminalJobsStore`（`run()` 构造一次）。
- 命令薄封装 + `CommandError::from_anyhow`；业务错误用 typed `ServiceError`
  （Validation/NotFound）。

## 4. TS 层

- **domain 扩宽**（`src/domain/terminalJobs.ts`）：`adapter: 'mock-scenario' | 'tauri'`、
  `persistence: 'session-only' | 'config'`；`execution/hostExecution/scope` 不变；
  新增 `terminalTauriCapabilities` / `backgroundJobTauriCapabilities`；
  `capabilitiesEqual` 改为接受两个变体（固定字段仍精确匹配，mcpServer 同款）。
- **IPC DTO**（`src/adapters/tauri/ipc/terminalJobs.ts`）：capabilities/snapshot/
  mutation 输入 wire 类型；`input` 参数 camelCase。
- **Mapper**（`src/adapters/tauri/mappers/terminalJobsMapper.ts`）：`unknown` 输入
  runtime 校验（expectRecord/enum/array/nullable），输出 detached domain 对象，
  再跑 domain snapshot validator；新增 mapper 测试。
- **Services**：`TauriTerminalService` / `TauriBackgroundJobService`（各自
  `getCapabilities()` 静态投影，load/mutation 走 IPC，closed 投影 + 
  `AppError.fromUnknown(..., 'IPC_ERROR')` 归一化）；transport 测试锁定命令名/
  camelCase 参数/hostile 字段不跨 IPC/mapper 输出/结构化失败归一化。
- **composition**：`runtimeConfig.ts` 增加 `terminal`/`backgroundJobs` keys
  （RUNTIME_FEATURE_KEYS + features 字面量，tsc 双向约束）；`createAppServices.ts`
  两个槽独立按 key 路由（desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock）；
  共享 `MockTerminalJobsService` 作为两个槽的 mockFallback（保持共享 aggregate
  语义）。`scripts/security-capability-policy.json` 同步
  `runtimeFeatureKeys` / `compositionImports` / terminal gate 双端 pin。

## 5. 兼容性与回滚

- 新增命令/DTO/migration 018 均 additive；旧 config DB（v17）升级到 v18 保行。
- 回滚：`terminal`/`backgroundJobs` 任一 key 改回 `'mock'` 即回 Mock（config
  改动，无需 revert 数据）；两键独立路由与 mcpHub/mcpServer 同款（混源边界按
  8.4.1 记录）。
- Mock fallback 保留不删（10.4.1 parity 前不提前删除）。
