# 设计：Task 9.4.1 Terminal And System Tools Integration Gate

## Boundary

- `src-tauri/src/services/mod.rs`：仅在 test build 注册跨服务集成测试模块
  `terminal_system_tools_integration_tests`。
- `src-tauri/src/services/terminal_system_tools_integration_tests.rs`：拥有真实
  migration fixture（`AppDatabase::open_at`，与 8.4.1 gate 相同范式）和完整闭环断言；
  只读生产 store API，不改任何生产代码。
- `src/app/createAppServices.test.ts`：核对/补齐五槽（terminal/backgroundJobs/
  tunnel/systemToolSettings/hooks）逐键路由与回退断言。
- `BACKEND_ROADMAP.md`：验证通过后标记 Task 9.4.1 完成、"下一步" → Task 10.1.1。
- 无 migration、无新命令、无新 IPC 面（"不在范围"）。

## Shared Database Fixture

1. 与 `mcp_hubs_integration_tests.rs`（8.4.1）同一范式：`tempfile::tempdir()` +
   `AppDatabase::open_at(root.join("data"))`，三个 store
   （`TerminalJobsStore`/`TunnelStore`/`SystemToolsStore`）共享这一个 config DB。
2. 三个 store 均注入固定时钟 `fixed_now()`，全部时间戳确定性。
3. 测试 workspace 使用平台化绝对路径常量（Windows `E:\gate\workspace`，其他
   `/gate/workspace`），目录无需存在（`workspace_path_key` 最佳努力归一化）。
4. reopen 测试：同一 data_dir 顺序打开两个 `AppDatabase`，证明跨"应用退出"恢复。

## Assertions（对照 PRD R1-R4）

- R1 跨聚合：单 DB 上 terminal/backgroundJobs/tunnel/systemToolSettings/hooks 各自
  惰性 seed revision 1；各自 mutation 只 bump 自己的乐观锁 slice；stale revision
  失败不影响兄弟 slice；最终 load 全链一致。
- R1 权限默认值：6 条 system tool 权限（workspace.inspect=allow-always、
  filesystem.read=ask、filesystem.write=deny、terminal.exec=ask、
  network.request=deny、mcp.call=ask）+ 4 条 hook 开关默认值。
- R1 危险命令/路径拒绝：terminal submit-input 与 background job start 的多行/未
  trim/空白命令拒绝；三个 workspace-scoped 聚合的相对路径（field=path）与空路径
  （field=workspacePath）拒绝。
- R1 端口拒绝：tunnel localPort 0/65536 拒绝、1/65535 接受；同 workspace active
  冲突拒绝（不 bump revision）、异 workspace 独立创建、stop 后可替换重建。
- R1 应用退出清理：drop stores 后 reopen 全部聚合恢复到精确 revision/state；SQL
  计数证明每个聚合恰好一行且无瞬态；`reset` 幂等；store API 从不注册 OS
  child/listener 句柄（drop+reopen 无需任何清理即证明）。
- R1 资源上限：sessions ≤12（13th 拒绝、close 后恢复）、jobs ≤50（51st 拒绝）、
  session output 500 行 cap（溢出 append 拒绝且 revision 不前进）、job log 超限
  状态 fail-closed（直接 SQL 注入 501 行日志后 load 拒绝，8.4.1/9.3.1 注入先例）。
- R2 policy 一致性：四个 capability 投影全链如实（terminal/jobs
  hostExecution=disabled、tunnel hostExecution/networkExposure=disabled、
  system tools execution/hostExecution=disabled、hooks
  execution/registration=disabled）；enforcement `evaluate_process`/
  `evaluate_network` 对任意 preference 恒 deny（不新增执行面）。
- R3 Mock rollback：核对 `createAppServices.test.ts` 五槽逐键路由
  （terminalOnly/backgroundJobsOnly/tunnelOnly/systemToolSettingsOnly/hooksOnly）与
  回退（rollback 分组内五槽断言）已存在；补齐 browser fallback 测试缺失的
  `tunnel` 实例断言。
- R4 平台差异：`workspace_path_key` 平台归一（Windows 大小写/分隔符/尾分隔符/
  `\\?\` 前缀共享同一 key；非 Windows 尾分隔符裁剪）；跨拼写访问同一持久化行
  （terminal/jobs/tunnel 三聚合各自验证）；terminal 与 tunnel 两个 store 对同一
  fixture workspace（`/mock/workspace` 平台常量）惰性 seed 同一 rich fixture；
  命令校验平台无关（多行命令在任何平台同样拒绝）。

## Risks And Mitigations

- 风险：注入的 overflow job 状态与 schema 漂移。缓解：注入只写
  `terminal_jobs_workspace_state` 单行，且只替换 `jobs_json`（UPDATE），其余由
  生产 store 读取；fail-closed 断言只依赖快照 validator。
- 风险：50 个 job/12 个 session 的循环使测试变慢。缓解：纯 config DB 内存写入，
  无进程/网络，实测成本可忽略。
- 风险：browser fallback 测试补齐可能与其他 gate 的断言风格冲突。缓解：只补一行
  `tunnel` 断言，与既有四槽断言完全同构。
- 风险：路线图 verifier 对 Task 9.4.1 的依赖/估时行敏感。缓解：实际交付正文不含
  `**依赖**：`/`**估时**：` 行，只更新状态行与第 8 节"下一步"指针。

## Rollout And Rollback

- 生产代码行为不变；测试 gate 可直接删除而不影响数据。
- 五个 feature key 继续可分别设为 `mock`；不删除任何 Mock implementation。
- 无 migration，因此不需要升级 fixture 或恢复流程变更。
