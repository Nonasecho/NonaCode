# Tunnel Vertical Slice (Task 9.2.1) — Design

## 1. R1 决策：确定性模拟 tunnel runtime（不开 tunnel gate）

**决策**：`tunnel` 槽从 Mock-only 升级为真实 Tauri 后端，但 tunnel runtime 面保持
**确定性模拟**——不真实 bind 端口、不打开网络监听器、不派生子进程，与 8.2.2
（MCP lifecycle）和 9.1.1（terminal/jobs supervisor）同一边界。

**理由**（按 PRD R1 要求记录）：

1. **security-capability-gate 机制不允许开启 gate**：`security-capability-policy.json`
   的 `serviceGates.*.enabled` 恒须为 `false`（`evaluateSecurityInventory` 对
   `enabled !== false` 直接报 `invalid-service-gate`）。本任务只能在
   `implementations` 槽内把单端 Mock pin 升级为 Tauri + Mock fallback 双端 pin
   （8.1.1 对 `mcp` gate 的 `mcpHub` 槽、9.1.1 对 `terminal` gate 的
   `terminal`/`backgroundJobs` 槽做了同样升级），gate 本身没有 enabled 通路。
2. **6.2.1 enforcement 恒 deny**：`evaluate_network`（以及 `evaluate_process`）对
   worktree preference 恒 Deny（"denied until the terminal gate is enabled"），
   真实 bind/监听没有授权路径；tunnel 的 `networkExposure` 与 `hostExecution`
   因此如实投影 `disabled`。
3. **依赖 allowlist**：rustDependencies 是 exact allowlist（新增网络监听/进程
   依赖会触发 `rust-tauri-dependency-set` finding）；本任务零新增 Rust 依赖
   （`url` 已在依赖中，仅用于 HTTPS URL 校验）。
4. **一致性与诚实投影**：与 8.2.2/9.1.1 相同，capabilities 如实投影
   `exposure=simulated`、`hostExecution=disabled`、`networkExposure=disabled`；
   R3 的 "restart/cleanup"（重开恢复、无部分状态）在模拟边界内由单测锁定
   「store 从不持有 OS 监听器/子进程句柄，应用退出无需关闭任何东西」，
   持久化状态为确定性数据行，无孤儿资源风险。

**capabilities 投影**（Mock vs Tauri）：

| 字段 | Mock | Tauri |
|---|---|---|
| adapter | `mock-scenario` | `tauri` |
| exposure | `simulated` | `simulated` |
| persistence | `session-only` | `config`（config DB per-workspace aggregate） |
| hostExecution | `disabled` | `disabled` |
| networkExposure | `disabled` | `disabled` |
| scope | `workspace` | `workspace` |

## 2. 存储与状态机

- **config DB migration 019**：`tunnel_workspace_state` 单表，per-workspace
  aggregate，keyed by `workspace_path_key`（复用 `services/workspace/path.rs`
  的 `workspace_path_key`，即 4.2.1/6.2.1 的路径规范：绝对路径 + 平台归一化）。
  一行存 tunnel revision 乐观锁 + `tunnel_json` 状态块（`null` 或 tunnel 对象，
  seed 时与 `src/mocks/fixtures/tunnelFixtures.ts` 逐字一致）。
- **状态机**（与 domain/Mock 逐一致）：
  - create：仅当现有 tunnel 为 `active` 时拒绝（"An active Tunnel already
    exists"）；空/stopped/failed 均可创建新的 active tunnel（生成
    `local-tunnel-<uuid>` + `https://local-tunnel.preview.invalid/<id>`）。
  - stop：仅匹配 id 的 active tunnel → stopped（`stoppedAt=updatedAt=now`）；
    缺失/不匹配 → NotFound("tunnel")，非 active → Validation("tunnelId")。
  - 每次变更后镜像 domain validator（id 模式、端口 1-65535、时间戳序、
    active/stopped/failed 元数据一致性、HTTPS 规范 URL）做全量校验，
    失败整体回滚（单事务原子提交）。
- **命令输入**：closed DTO，`action` 判别（create-tunnel/stop-tunnel）+
  逐 action 校验（localPort / tunnelId），与 domain 的 discriminated union
  一致。workspace path 除 domain 的 trim/bounds 外，在 store 边界经
  `workspace_path_key` 做绝对路径/归一化校验（R3 policy）。
- **确定性 seed**：lazy seed，路径为 `/mock/workspace`（Windows 平台化
  `E:\mock\workspace`，与 terminal 同款）时插入 rich fixture
  （`tunnel-fixture-active`，与 `createTunnelFixture` 逐字一致），其余
  workspace 空 state（revision 1）；`reset()`（测试边界，非 IPC）清空重 seed。
- **fixture 文案决策**：seed fixture 逐字镜像 Mock（8.2.2 "fixture 模板逐
  server 一致" 同一决策），capabilities 字段携带诚实投影；新增变更行使用
  中性 code-owned 文案。

## 3. Rust 结构

- `services/tunnel/mod.rs` + `store.rs`（无 `runtime.rs`：模拟 tunnel 无长生命
  周期进程/流/监听器状态，按 rust-structure "runtime.rs only for long-lived
  process/stream state"）。
- `commands/tunnel.rs`：4 个命令 `tunnel_get_capabilities` / `tunnel_load` /
  `tunnel_create` / `tunnel_stop`，注册进 `tauri::generate_handler!`。
- `AppState` 增加 `tunnel_store: TunnelStore`（`run()` 构造一次）。
- 命令薄封装 + `CommandError::from_anyhow`；业务错误用 typed `ServiceError`
  （Validation/NotFound）。

## 4. TS 层

- **domain 扩宽**（`src/domain/tunnel.ts`）：`adapter: 'mock-scenario' | 'tauri'`、
  `persistence: 'session-only' | 'config'`；`exposure/hostExecution/
  networkExposure/scope` 不变；新增 `tunnelTauriCapabilities`；
  `capabilitiesEqual` 改为接受两个变体（固定字段仍精确匹配，terminal/mcpHub
  同款）。
- **IPC DTO**（`src/adapters/tauri/ipc/tunnel.ts`）：capabilities/snapshot/
  mutation 输入 wire 类型；`input` 参数 camelCase。
- **Mapper**（`src/adapters/tauri/mappers/tunnelMapper.ts`）：`unknown` 输入
  runtime 校验（expectRecord/enum/nullable/显式 nullable tunnel 字段），输出
  detached domain 对象，再跑 domain snapshot validator；新增 mapper 测试。
- **Service**：`TauriTunnelService`（`getCapabilities()` 静态投影，
  load/create/stop 走 IPC，closed DTO 投影 + `AppError.fromUnknown(..., 'IPC_ERROR')`
  归一化）；transport 测试锁定命令名/camelCase 参数/hostile 字段不跨
  IPC/mapper 输出/结构化失败归一化。
- **composition**：`runtimeConfig.ts` 增加 `tunnel` key（RUNTIME_FEATURE_KEYS +
  features 字面量，tsc 双向约束）；`createAppServices.ts` 按 key 路由
  （desktop 默认 Tauri、浏览器回退 Mock、单键回退 Mock）；
  `scripts/security-capability-policy.json` 同步 `runtimeFeatureKeys` /
  `compositionImports` / tunnel gate 双端 pin。
- **UI**：`TunnelDockSurface` 文案改为 capability 驱动（adapter=tauri 时
  头部/加载/URL/空态不再带 "Mock"/"模拟" 前缀，与 7.1.1/8.1.1 同款）。

## 5. 兼容性与回滚

- 新增命令/DTO/migration 019 均 additive；旧 config DB（v18）升级到 v19 保行。
- 回滚：`tunnel` key 改回 `'mock'` 即回 Mock（config 改动，无需 revert 数据）。
- Mock fallback 保留不删（10.4.1 parity 前不提前删除）。
