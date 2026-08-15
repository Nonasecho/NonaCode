# 设计：Task 10.1.1 App Settings Vertical Slice

## Boundary

```text
src-tauri/src/db/migrations/config/021_app_settings.sql   # schema change
src-tauri/src/db/migrations/mod.rs                        # register migration + tests
src-tauri/src/services/app_settings/{mod.rs,store.rs}     # config store（settings + 预留 updates）
src-tauri/src/commands/app_settings.rs                    # app_settings_load / mutate_settings
src-tauri/src/commands/mod.rs
src-tauri/src/lib.rs                                      # AppState 字段 + generate_handler!
src-tauri/src/services/mod.rs
src-tauri/src/db/recovery.rs                              # LATEST config 20 -> 21

src/adapters/tauri/ipc/appSettings.ts                     # wire DTO
src/adapters/tauri/mappers/appSettingsMapper.ts           # runtime mapper（unknown 边界）
src/adapters/tauri/mappers/appSettingsMapper.test.ts
src/services/TauriAppSettingsService.ts                   # 真实 adapter + closed DTO 投影
src/services/TauriAppSettingsService.test.ts
src/domain/appSettings.ts                                 # capabilities 域扩宽（9.1.1 模式）
src/domain/appSettings.test.ts
src/mocks/fixtures/appSettingsFixtures.ts                 # about boundary 文案升级
src/app/runtimeConfig.ts                                  # feature key `appSettings`
src/app/createAppServices.ts                              # 逐键路由 + Mock fallback
src/app/runtimeConfig.test.ts
src/app/createAppServices.test.ts
src/App.test.tsx / src/app/AppShell.test.tsx              # config 字面量补键
scripts/security-capability-policy.json                   # feature key + composition import
src/test/security-capability-gate.test.ts                 # fixture 同步
src/features/app-settings/AppSettingsView.tsx             # capability 驱动文案（9.1.1 模式）
src/features/app-settings/AppSettingsView.test.tsx
BACKEND_ROADMAP.md / .trellis/spec/backend/migration-recovery.md
```

## Data & Invariants

- Migration 021（分配自 `db/migrations/mod.rs` 下一空闲连续编号）：`app_settings_state` application-scoped 单例行（`singleton_id = 1` CHECK、`settings_revision`/`updates_revision` ≥ 1 CHECK、`settings_json`/`updates_json` `json_valid` CHECK、`updated_at` 非空）。
- 单例聚合镜像 `MockAppSettingsStore`（一个 store 同时持有 settings 与 update 快照）：settings 块（revision + theme/effectiveTheme/language/general/about）+ 预留 updates 块（10.2.1 的 appUpdates 槽，惰性 seed 与 `createAppUpdateFixture` 逐一致，无 IPC 命令暴露）。
- 惰性 seed 与 `createAppSettingsFixture` 逐一致：revision 1、theme=system、effectiveTheme=resolveAppTheme(system, 'light')=light、language=zh-CN、general（restoreLastSession=true、desktopNotifications=true、confirmBeforeQuit=false）、about 六字段。
- 状态机与 `src/domain/appSettings.ts` 逐一致：5 个 mutation action；每次有效 mutation revision +1（同值也 bump——controller 断言 `expectedRevision + 1`，无 semantic no-op）；stale revision → `ServiceError::Validation` field=expectedRevision；结果快照全量 domain 校验后才提交（单事务）。
- Bounds 全部按 UTF-16 code-unit（`encode_utf16().count()`）：productName 1-80、version 1-32、build 1-80、license 1-80、boundary 1-240，全部 trim。
- R3 unknown/new fields compatibility：持久化 JSON 的未知顶层字段 serde 默认忽略（load 注入 futureField 测试）；capabilities 是代码自有常量投影（快照永不携带未知 capability key，fail-closed）；mutation 未知 action fail-closed、已知 action 多余字段忽略。

## IPC & Mapping

- 命令：`app_settings_load`（无参）、`mutate_settings`（`input: AppSettingsMutationInputDto`，camelCase 参数键 `expectedRevision`/`theme`/`language`/`enabled`）。
- 响应 DTO 显式 `#[serde(rename_all = "camelCase")]`；TS 侧 `invoke` 返回 `unknown`，mapper 用 `expectRecord`/`expectEnum` 全字段校验后过 `appSettingsSnapshotValidationError`，输出 detached domain 对象。
- 错误边界沿用共享 `CommandResult`/`CommandError::from_anyhow`；Tauri service 用 `AppError.fromUnknown(..., 'IPC_ERROR')` 归一。
- 请求经 closed DTO 投影（只投影 action 所需字段），`secret`/`sourceText` 等多余字段不跨 IPC（transport 测试断言）。

## Capabilities（照 9.1.1 模式扩宽）

- `AppSettingsCapabilities`：adapter（mock-scenario|tauri）、persistence（session-only|config）、theme（simulated|persisted）、language（simulated|persisted）、general（simulated|persisted）、about（simulated|real）。
- Mock 变体 `APP_SETTINGS_CAPABILITIES` 与 Tauri 变体 `appSettingsTauriCapabilities`；domain validator 双变体接受、未知键 fail-closed（精确 6 键）；Rust 侧 `app_settings_capabilities()` 投影 `{tauri, config, persisted, persisted, persisted, real}` 与 TS 一致。

## Rollout / Rollback

- feature key `appSettings` 默认 desktop=Tauri、浏览器=Mock、单键可回退 Mock（`createDefaultRuntimeConfig` + `createAppServices` 三元 + security policy 精确 allowlist）。
- rollback = 单键切回 Mock；additive migration 保持可读；无 down migration。
- `appUpdates` 槽本任务不改路由（仍 Mock），Rust store 的 updates 块为其预留共享结构。

## Risks

- 并发：config DB 连接级 Mutex + 单事务（读取 → 校验 → 写入），跨命令无共享可变状态。
- 恢复：config v1/v2 fixture → v21 升级断言 + recovery harness LATEST 更新；WAL-safe backup/restore 不受新表影响。
- 隐私/安全：capabilities 无宿主行为（不应用主题、不调系统通知、不触 updater）；错误/日志只含 code-owned 字段；无路径/进程/网络/secret 面。
