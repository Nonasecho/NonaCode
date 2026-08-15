# System Tool Settings And Hooks (Task 9.3.1) — Design

## 1. R1 决策：application-scoped 配置聚合（不开 hook gate）

**决策**：`hooks`/`systemToolSettings` 两槽从 Mock-only 升级为真实 Tauri 后端，
但只持久化配置记录——不执行任何工具、不注册/运行任何真实 Hook，与
8.2.2/9.1.1/9.2.1 同一边界。

**理由**：

1. **security-capability-gate 机制不允许开启 gate**：`serviceGates.*.enabled`
   恒须为 `false`；本任务只能在 `hook` gate 的 `implementations` 槽内把单端
   Mock pin 升级为 Tauri + Mock fallback 双端 pin（`hooks` 与
   `systemToolSettings` 两个槽，8.1.1/9.1.1/9.2.1 同款升级）。
2. **契约无执行方法**：SystemTool/Hook 契约只有 load/setPermission/reset 与
   load/setEnabled/reset；没有 script/command 字段，R3 明确不新增 contract 外
   的脚本执行方法。hook enablement 只是配置（registration 保持 disabled）。
3. **依赖 allowlist**：rustDependencies 是 exact allowlist；本任务零新增 Rust
   依赖（chrono/serde/rusqlite/anyhow 均已存在）。
4. **一致性与诚实投影**：capabilities 只扩宽 adapter/persistence 真实变体，
   execution/hostExecution/registration 保持 disabled；`policy`/`configuration`
   保持 Mock 语义（session-only/simulated）——PRD 只授权 adapter/persistence
   扩宽，且执行面 disabled 意味着记录的策略/开关仍是非权威投影；UI 文案由
   adapter 驱动，不把持久化行为描述为 session-only。

**capabilities 投影**（Mock vs Tauri）：

| 字段 | Mock (system tools) | Tauri (system tools) | Mock (hooks) | Tauri (hooks) |
|---|---|---|---|---|
| adapter | `mock-scenario` | `tauri` | `mock-scenario` | `tauri` |
| policy | `session-only` | `session-only` | — | — |
| configuration | — | — | `simulated` | `simulated` |
| execution | `disabled` | `disabled` | `disabled` | `disabled` |
| persistence | `session-only` | `config`（config DB） | `session-only` | `config`（config DB） |
| hostExecution | `disabled` | `disabled` | — | — |
| registration | — | — | `disabled` | `disabled` |
| scope | `application` | `application` | `application` | `application` |

## 2. 存储与状态机

- **config DB migration 020**：`system_tool_hooks_state` 单表，application 单例
  （`singleton_id = 1` CHECK），一行存两个独立 revision 乐观锁 +
  两个 JSON 状态块（system tools 权限目录、hooks enablement 目录），与
  `src/mocks/MockSystemToolsStore.ts` / `src/domain/systemTools.ts` 逐一致。
  契约无 workspace 参数 → 无 workspace path key。
- **状态机**（与 domain/Mock 逐一致）：
  - set-permission / set-enabled：更新单条目录并 revision += 1；
    expectedRevision 不匹配 → Validation（"stale"）；目录 ID 不存在 → NotFound。
  - reset：恢复 lazy-seed fixture 并 revision += 1。
  - 每次变更后镜像 domain validator 全量校验（目录顺序/ID 唯一/category-id
    对应/permission enum/boolean/trimmed UTF-16 bounds 80/400/400/revision ≥ 1），
    单事务原子提交，失败整体回滚。
- **命令输入**：closed DTO，`action` 判别（set-permission/reset 与
  set-enabled/reset），逐 action 校验；reset 只允许 action+expectedRevision
  （镜像 domain 的 exact-key 规则）。
- **确定性 seed**：惰性 seed，两个目录均 revision 1，内容与
  `createSystemToolSettingsFixture` / `createHookSnapshotFixture` 逐字一致
  （fixture capabilityExplanation 改为中性 code-owned 文案，两种路由共享）；
  `reset()`（测试边界，非 IPC）清空重 seed。
- **fixture 文案决策**：原 fixture 文案声称 "Mock 只…"；真实路由下属误导。
  升级 fixture 为中性 code-owned 文案（"记录该工具的权限策略；不…" /
  "只投影开关状态；不…"），Mock 与 Rust seed 共享同一份（8.2.2 "fixture 模板
  逐 server 一致" 同一决策）。

## 3. Rust 结构

- `services/system_tools/mod.rs` + `store.rs`（无 runtime.rs：纯配置记录，无
  长生命周期进程/流状态）。
- `commands/system_tools.rs`：6 个命令 `system_tool_settings_load` /
  `system_tool_settings_set_permission` / `system_tool_settings_reset` /
  `hook_settings_load` / `hook_settings_set_enabled` / `hook_settings_reset`，
  注册进 `tauri::generate_handler!`（契约无 getCapabilities → 不发明）。
- `AppState` 增加 `system_tools_store: SystemToolsStore`（`run()` 构造一次）。
- 命令薄封装 + `CommandError::from_anyhow`；业务错误用 typed `ServiceError`
  （Validation/NotFound）。

## 4. TS 层

- **domain 扩宽**（`src/domain/systemTools.ts`）：新增
  `SystemToolSettingsCapabilities`/`HookCapabilities` 接口（adapter 与
  persistence 双变体）；新增 `systemToolSettingsTauriCapabilities` /
  `hookTauriCapabilities`；快照校验改为双变体 capability 检查（固定字段精确
  匹配，tunnel/terminal 同款）。
- **IPC DTO**（`src/adapters/tauri/ipc/systemTools.ts`）：两个 snapshot +
  两个 mutation 输入 wire 类型；`input` 参数 camelCase。
- **Mapper**（`src/adapters/tauri/mappers/systemToolsMapper.ts`）：`unknown`
  输入 runtime 校验（expectRecord/enum/array/boolean），输出 detached domain
  对象，再跑 domain snapshot validator；新增 mapper 测试（有效双变体/缺失字段/
  非法枚举/目录不完整/乱序/event 不对应）。
- **Service**：`TauriSystemToolSettingsService`/`TauriHookService`
  （load/mutation 走 IPC，closed DTO 投影 + `AppError.fromUnknown` 归一化）；
  transport 测试锁定命令名/camelCase 参数/hostile 字段不跨 IPC/mapper 输出/
  结构化失败保留 code/legacy 与 mapper 失败归一化 IPC_ERROR。
- **composition**：`runtimeConfig.ts` 增加 `systemToolSettings`/`hooks` 两个
  key（RUNTIME_FEATURE_KEYS + features 字面量，tsc 双向约束）；
  `createAppServices.ts` 按 key 路由（desktop 默认 Tauri、浏览器回退 Mock、
  单键回退 Mock；两 Mock 槽共享同一 `MockSystemToolsStore`，两 Tauri adapter
  共享同一 Rust store）；`scripts/security-capability-policy.json` 同步
  `runtimeFeatureKeys` / `compositionImports` / `hook` gate 双端 pin。
- **UI**：`SystemToolsView` 头部/边界提示/Hook 状态文案与 reset 确认文案改为
  capability 驱动（adapter=tauri 时不再带 "Mock"/"session-only" 前缀，与
  9.1.1/9.2.1 同款）。

## 5. 兼容性与回滚

- 新增命令/DTO/migration 020 均 additive；旧 config DB（v19）升级到 v20 保行
  （fixture 测试覆盖 v1/v2/v7/v8/v12-v18 → v20）。
- 回滚：`systemToolSettings`/`hooks` key 改回 `'mock'` 即回 Mock（config 改动，
  无需 revert 数据）。
- Mock fallback 保留不删（10.4.1 parity 前不提前删除）。
