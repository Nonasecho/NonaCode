# 设计：Task 10.2.1 App Update Platform Integration

## Boundary

```text
src-tauri/src/services/app_settings/store.rs                # updates 块真实化：DTO + load/check/download + 全量校验
src-tauri/src/commands/app_settings.rs                      # app_update_load / check_for_updates / download_update
src-tauri/src/lib.rs                                        # generate_handler! 注册（152 -> 155）
src/adapters/tauri/ipc/appSettings.ts                       # App Update wire DTO
src/adapters/tauri/mappers/appUpdateMapper.ts (+.test.ts)   # runtime mapper（unknown 边界）
src/services/TauriAppUpdateService.ts (+.test.ts)           # 真实 adapter + closed DTO 投影
src/domain/appSettings.ts                                   # capabilities 域扩宽（9.1.1 模式）
src/domain/appSettings.test.ts
src/features/app-settings/AppSettingsView.tsx (+.test.tsx)  # capability 驱动文案
src/features/app-settings/useAppSettingsState.ts (+.test.tsx)
src/app/runtimeConfig.ts / runtimeConfig.test.ts            # feature key `appUpdates`
src/app/createAppServices.ts / createAppServices.test.ts    # 逐键路由 + Mock fallback
src/App.test.tsx / src/app/AppShell.test.tsx                # config 字面量补键
scripts/security-capability-policy.json                     # feature key + composition import
src/test/security-capability-gate.test.ts                   # fixture 同步
BACKEND_ROADMAP.md
```

## R1 决策记录：custom Rust IPC，不用 Tauri updater plugin

- **选定方案**：custom Rust IPC + config DB 持久化的确定性模拟（复用 10.1.1 的
  updates 块），不引入 `tauri-plugin-updater`。
- **安全/依赖**：updater plugin 需要真实发布端点、签名公钥、网络下载与安装面，
  会新增 `tauri-plugin-updater` 直接依赖并打开网络/签名/安装能力；security gate
  对新增 Tauri 依赖与网络/进程面是默认拒绝，且 10.2.1 契约没有 install。
- **平台现实**：Tauri 桌面模拟不需要宿主 updater 能力；check/download 是确定性
  状态机，与 Mock 逐一致，capabilities 如实投影 check/download=simulated（无真实
  下载因此无签名/完整性校验路径）。
- **无 install contract**：契约只有 load/check/download；`ready` 表示确定性发布
  记录已准备，应用绝不自动安装/重启；恢复说明见 R4。

## Data & Invariants

- 复用 migration 021 单例行（settings + updates 双 JSON 块、双 revision 乐观锁），
  **无 schema 变更**；`ensure_updates_state` 在空库时 seed 双块并单事务持久化
  （镜像 `ensure_settings_state`）。
- 持久化 `AppUpdatesState` 不再携带 capabilities 字段：capabilities 是代码自有
  常量投影（与 settings 块同款设计）；10.1.1 旧行携带的 capabilities 字段被 serde
  忽略（向前兼容，有测试）。
- 状态机与 `MockAppSettingsStore.checkForUpdates/downloadUpdate` 逐一致：check
  bump revision +1 + checkedAt（ready 保持 progress 100；current >= latest →
  up-to-date 无 release；否则 available）；download 要求 available+release →
  ready（progress 100 + downloadedAt）；stale → `ServiceError::Validation`
  field=expectedRevision；每次有效命令恰好 bump 1。
- 全量 domain 校验（`validate_app_updates_state` 镜像 `appUpdateSnapshotValidationError`）：
  正 revision、status 枚举、release 对应（up-to-date 无 release / available|ready
  必有且 version==latest）、版本顺序（available/ready 要求 current < latest）、
  progress 0..100 且 ready==100、checkedAt/downloadedAt canonical ISO（Z 结尾 +
  RFC3339 millis 往返）、UTF-16 bounds（version 1-32、name 1-120、notes 1-1000、
  sizeLabel 1-32，全部 trim）。
- `compare_app_versions` 镜像 TS：按 '.' 分段、取每段前导数字（缺失/非数字 → 0）、
  缺段补 0 逐位比较。

## IPC & Mapping

- 命令：`app_update_load`（无参）、`check_for_updates`/`download_update`
  （`input: AppUpdateCommandInputDto`，camelCase 参数键 `expectedRevision`）。
- 响应 DTO 显式 `#[serde(rename_all = "camelCase")]`；TS 侧 `invoke` 返回
  `unknown`，`mapAppUpdateSnapshotIpc` 用 expectRecord/expectEnum/expectNullable
  全字段校验后过 `appUpdateSnapshotValidationError`，输出 detached domain 对象。
- 错误边界沿用共享 `CommandResult`/`CommandError::from_anyhow`；Tauri service 用
  `AppError.fromUnknown(..., 'IPC_ERROR')` 归一。
- 请求经 closed DTO 投影（只投影 `expectedRevision`），`secret`/`sourceText` 等
  多余字段不跨 IPC（transport 测试断言）。

## Capabilities（照 9.1.1 模式扩宽）

- `AppUpdateCapabilities`：adapter（mock-scenario|tauri）、persistence
  （session-only|config）、check（simulated）、download（simulated）。
- Mock 变体 `APP_UPDATE_CAPABILITIES` 与 Tauri 变体 `appUpdateTauriCapabilities`；
  domain validator 精确 4 键、双变体接受、未知键 fail-closed；Rust 侧
  `app_update_capabilities()` 投影 `{tauri, config, simulated, simulated}` 与 TS
  一致。
- UI 文案 capability 驱动：adapter=tauri 时状态标签/描述/按钮不带 "Mock" 前缀
  （"发现新版本"/"下载更新"/"config DB 中的确定性流程"）。

## Rollout / Rollback

- feature key `appUpdates` 默认 desktop=Tauri、浏览器=Mock、单键可回退 Mock
  （`createDefaultRuntimeConfig` + `createAppServices` 三元 + security policy
  精确 allowlist）；appSettings 与 appUpdates 可独立回退。
- rollback = 单键切回 Mock；无 schema 变更、无 down migration。
- 发布恢复：`available` → 重新 check；`ready` → 保持或 reset 回 seed；旧 10.1.1
  行（带 capabilities 字段）直接读取。

## Risks

- 并发：config DB 连接级 Mutex + 单事务（读取 → 校验 → 写入），跨命令无共享可变
  状态。
- 恢复：config 版本保持 21；WAL-safe backup/restore 不受影响。
- 隐私/安全：无网络、无真实下载、无签名/安装面；错误/日志只含 code-owned 字段。
