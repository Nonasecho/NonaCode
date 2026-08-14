# MCP And Hubs Integration Gate (Task 8.4.1) — Design

## 目标与范围

以测试为主的 Phase 8 收尾门禁：验证 hub → config → lifecycle/tools 与
ClawHub → SkillLibrary 两条链在同一迁移后的 config DB 上端到端一致。除非暴露
缺陷，否则不修改生产代码。参照 `automation_integration_tests.rs` /
`workflow_execution_integration_tests.rs` 的单 fixture + 多 store 范式。

## 被测生产面（只读使用，不改动）

| Store | 关键方法 | 状态来源 |
|---|---|---|
| `McpHubStore` (8.1.1) | `browse` / `install`（`with_now` 注入固定时钟） | config DB migration 015，seed 与 `mcpHubFixtures.ts` 一致（`schema-lens` 预置 installed） |
| `McpServerStore` (8.2.1/8.2.2) | `load` / `create` / `enable` / `disable` / `restart` / `test_connection` / `run_diagnostics` / `list_tools` | config DB migration 016；`load_installed_sources` 实时投影 `mcp_hub_entry` installed 行 |
| `ClawHubStore` (8.3.1) | `browse` / `mutate`（install/update/replace） | config DB migration 017（catalog 惰性 seed）+ `SkillLibraryStore` 实时投影 |
| `SkillLibraryStore` (2.3.x) | `load` / `create_skill` / `registry_mutation` / `initialize` | 磁盘 `skills/` 扫描 + config DB `skill_library_state`；`reconcile` 删除消失成员并 bump catalog revision |

## 关键语义（决定断言）

1. **hub → server 投影**：`mcp_server.load().installed_sources` 是 `mcp_hub_entry`
   `installation_status='installed'` 的实时投影；`create/update` 引用未安装/未知
   source 时返回 `Validation("sourceEntryId")`（R2）。
2. **两阶段安装状态机在单事务内完成**：`install` 的 `available → installing →
   installed` 全部在一个 SQLite 事务中，任何失败（stale revision / 未知 entry /
   重复安装）都会整体回滚，事务外永远观察不到 `installing`（R2/R3）。
3. **8.2.2 无瞬态持久化**：enable/disable/restart/test/diagnose 各自单事务原子
   提交，稳定态之间无中间行；重开数据库后 status 必为稳定态（R3）。
4. **ClawHub 投影派生自 SkillLibrary 快照**：`browse` 每次调 `skill_library.load()`
   （内部 reconcile）。Skill 从库中消失（磁盘目录被移除 → reconcile 删除成员并
   bump catalog revision）后，ClawHub 投影回退到 `not-installed`（删除回退）。
5. **policy 恒 deny**：capabilities 面 `toolExecution/hostExecution/networkAccess`
   （server）、`networkAccess/filesystemAccess/packageExecution`（hub/clawhub）、
   `packageExecution/networkAccess`（skill）保持 disabled；enforcement evaluator
   （`evaluate_process` / `evaluate_network`）对任意 stage preference 恒 Deny（R4）。

## Revision 推演（写进测试断言）

MCP 链（固定时钟 `2026-08-16T09:30:00.000Z`）：
- hub catalog rev 1（seed）→ install `repo-navigator` → rev 2。
- server catalog rev 1（seed）→ create（引用 `repo-navigator`）→ rev 2，新 server rev 1。
- 新 server：enable(1→2) → restart(2→3) → test_connection(3→4, health=healthy 默认模板)
  → run_diagnostics(4→5, 默认 pass/local-shape) → list_tools(5, 不 bump, 默认 1 rev/空工具)
  → disable(5→6, 清空 last_test/last_diagnostics、health=untested、保留 last_started_at)。

ClawHub 链（library catalog rev 起始 1，无 skill）：
- install `clawhub.context-lens` 1.4.0 → lib rev 2（membership +1）、skill rev 1。
- install `clawhub.planning-compass` 1.4.0 → lib rev 3、skill rev 1。
- update `clawhub.planning-compass` 1.6.0 → lib rev 3（update 不 bump catalog）、skill rev 2。
- `create_skill` 本地 "Release Notes"（`release-notes-local`）→ lib rev 4、skill rev 1。
- install `clawhub.release-notes` 1.2.0（conflict_policy=backup）→ replaced（lib rev 4 不变、
  skill rev 2、source=clawhub、conflict_resolution=backup-recorded）。
- 删除回退：移除 context-lens 的 `skills/<skill_id>` 目录 → `skill_library.load()`
  reconcile → lib rev 5（membership -1）；`claw_hub.browse` 投影 context-lens → not-installed，
  planning-compass/release-notes 仍 installed。

## 测试文件布局

- 新文件 `src-tauri/src/services/mcp_hubs_integration_tests.rs`（`#[cfg(test)]` 模块，
  在 `services/mod.rs` 注册），5 个测试：
  1. `mcp_hub_install_projects_into_server_lifecycle_and_stays_consistent`（R1 spine）
  2. `offline_failed_install_leaves_no_partial_state_and_rejects_unknown_sources`（R2）
  3. `transient_states_are_never_persisted_and_reopen_stays_consistent`（R3）
  4. `clawhub_mutation_syncs_skill_library_and_projection_rolls_back_on_delete`（R1 后半 + 删除回退）
  5. `capabilities_stay_disabled_and_enforcement_denies_process_and_network`（R4）
- `createAppServices.test.ts` 已覆盖 mcpHub/mcpServer/clawHub 逐键路由与回退断言
  （含 clawHub Tauri + skillLibrary Mock 混源边界），R5 仅核对，不改动。

## 门禁

cargo fmt / clippy -D warnings / cargo test + pnpm tsc / vitest / build（含
check:security）+ `verify_contracts.mjs` / `verify_backend_roadmap.mjs` 全绿；
BACKEND_ROADMAP 8.4.1 标记完成 + 实际交付 + 下一步 → Task 9.1.1。
