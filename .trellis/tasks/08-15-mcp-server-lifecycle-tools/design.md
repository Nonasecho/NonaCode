# MCP Server Lifecycle, Tools And Diagnostics — Design (Task 8.2.2)

## 目标

补齐 `mcpServer` 契约剩余 6 方法: `enable` / `disable` / `restart` / `testConnection` / `diagnose` / `listTools`,基于 8.2.1 的 config 016 配置面。

## R2 决策: 进程/传输运行时边界

**决策: 不真实 spawn 进程,不建立网络连接。** 全部 6 个操作是确定性模拟状态机 + fixture 投影,与 Mock store 逐一致,由 config DB 持久化。理由:

- **安全 gate 现状**: `execution_policy` 的 `evaluate_process` / `evaluate_network` 恒 deny(Task 6.2.1),MCP security gate(Task 8.1.1/8.2.1)把 `toolExecution` / `hostExecution` / `networkAccess` 钉死在 `disabled`;真实 stdio spawn 需要白名单/受控 spawn 机制,该机制由 Task 9.1.1(process supervisor)与 Phase 10 release gate 承接,不属于本任务。
- **Capability 契约固定**: `src/domain/mcpServer.ts` 的 `McpServerCapabilities` 只允许 `lifecycle: 'simulated'`、`connectionTest: 'simulated'`、`diagnostics: 'fixture'`、`toolDiscovery: 'fixture'`(无 'real' 变体)。诚实投影即保持这些值。
- **验收映射(模拟边界内可测)**:
  - stdio/streamable-http/sse 三 transport 的 testConnection 语义 → 每个 seeded server 的 fixture 模板按 transport 类型给出确定 outcome(local stdio healthy / knowledge streamable-http healthy / legacy sse unhealthy),与 Mock `connectionTemplate` 逐一致。
  - timeout → 确定性即时结果,永不挂起;测试断言重复调用结果可复现且 bounded。
  - crash cleanup → 生命周期操作单事务原子提交,瞬态状态(enable/disable/restarting)永不可观测、永不持久化;失败(如 stale revision)回滚到前一个稳定状态;新增 `test_and_diagnose_reject_persisted_transient_status` 测试验证损坏行(瞬态状态)被拒绝而不是被测试/诊断。
  - stop/close 清理 → disable 从 running 与 error 都能确定性收敛到 disabled(含无 prior start 的 error 状态),测试覆盖。
  - tool schema validation → `validate_tool`/`validate_tool_schema`/`validate_tool_property` 镜像 domain `mcpServerToolDefinitionValidationError`(property type/enum/required 边界)。
  - secret redaction → env/header 值在 8.2.1 已不落 snapshot;本任务 receipt/report/tool 内容全部 code-owned fixture copy,无秘值。
  - 诊断稳定性 → 同输入同输出(report id/generatedAt 除外),checks 内容字节级与 `mcpServerFixtures.ts` 一致。

## 数据与持久化

- 无新 migration: 016 已预留 `last_test_json` / `last_diagnostics_json` / `tools_revision` / `tools_json`。`tools_revision`/`tools_json` 保持 NULL——tools 是只读 fixture 投影(与 Mock 一致,Mock 不持久化 tools),`listTools` 不写库。
- 每 server 行: lifecycle 操作 revision+1 并清空 health/last_test/last_diagnostics;test/diagnose revision+1;listTools 不 bump revision(纯读)。
- fixture 模板(connection outcome / diagnostic checks / tool catalog)以 Rust 常量镜像 `src/mocks/fixtures/mcpServerFixtures.ts`,按 seeded serverId 查找,未知 server 落 default(local healthy / pass / toolsRevision 1 空 tools),与 Mock `connectionTemplate` / `diagnosticTemplate` / `toolCatalog` 一致。

## 状态机与校验

- 输入: 6 命令共用闭式 `McpServerTargetInputDto { action, serverId, expectedServerRevision }`;`validate_target_input` 镜像 domain `targetOperationInputValidationError`(action/serverId/positive revision)。
- 双乐观锁沿用 8.2.1: target 操作只锁 server revision(不 bump catalog);stale → `Validation("expectedServerRevision")`;unknown → `NotFound("server")`。
- 转换规则与 domain `canEnable/canDisable/canRestart/canTest/canDiagnose/canListTools` 逐一致:
  - enable: disabled|error → running;health 重置 untested;lastStartedAt=now;lastTest/lastDiagnostics 清空。
  - disable: running|error → disabled;lastStartedAt 保留;health 重置。
  - restart: running → running;lastStartedAt=now;lastRestartedAt=now;health 重置。
  - test: 任意稳定态;healthStatus=outcome;lastTest 新 receipt(id `connection-<uuid>`,testedAt=now)。
  - diagnose: 任意稳定态;lastDiagnostics 新 report(id `diagnostic-<uuid>`,generatedAt=now);health/lastTest 保留。
  - listTools: 仅 running;返回 fixture catalog,serverRevision=current(不推进)。
- 结果校验镜像 `serverResultValidationError` / `mcpServerToolsResultValidationError`(稳定终态、bounded/unique/ordered tools、total 一致、hasMore=false/nextCursor=null)。

## TS 侧

- `ipc/mcpServer.ts`: 新增 target-operation args + 6 个结果 DTO + tool DTO(properties 为对象、additionalProperties=false、hasMore=false/nextCursor=null)。
- `mappers/mcpServerMapper.ts`: 6 个结果 mapper(runtime 校验 + domain 校验)+ tool/property/schema/hints mapper;hasMore/nextCursor/additionalProperties 用 expectBoolean + 显式 false/null 判定(expectEnum 只支持字符串)。
- `TauriMcpServerService`: 6 方法接真实 IPC(闭式 `projectTargetOperation` 投影,stray/secret 不跨 IPC;错误仅保留 code + code-owned 消息)。
- feature key `mcpServer`、security policy 双端 pin、composition 路由沿用 8.2.1,无改动。

## 已知限制

- 模拟边界: 无真实进程/网络/超时计时器;`lifecycle`/`connectionTest` 保持 `simulated`、`diagnostics`/`toolDiscovery` 保持 `fixture`。
- `tools_revision`/`tools_json` 列预留但恒 NULL(与 Mock 一致,不持久化 tools)。
- 并发: SQLite 单写事务序列化 target 操作;无 Mock 的 begin/complete 两阶段可见性(瞬态不对外可见,是模拟边界的简化)。
