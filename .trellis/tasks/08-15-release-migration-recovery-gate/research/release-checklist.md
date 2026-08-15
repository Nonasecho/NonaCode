# Release Checklist（Task 10.5.1）

执行日期：2026-08-15（与任务 branch `backend/p10-task-10.5.1-release-gate` 一致）

本 checklist 落盘 PRD R1（质量命令 / 主要 workflow smoke / 无严重安全缺陷审计）与 R5
（feature rollback 全绿核对 + 安装包 smoke 的可行等价验证）的执行证据。

## R1-1 质量命令

| # | 命令 | 结果 | 证据 |
|---|---|---|---|
| 1 | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | ✅ PASS | exit 0 |
| 2 | `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | ✅ PASS | exit 0 |
| 3 | `cargo test --manifest-path src-tauri/Cargo.toml` | ✅ PASS | 560 tests（含本任务新增 memory v3→v4 fixture 测试） |
| 4 | `pnpm tsc --noEmit` | ✅ PASS | 由 `pnpm build` 覆盖，exit 0 |
| 5 | `pnpm tsc --noEmit -p tsconfig.node.json` | ✅ PASS | 由 `pnpm build` 覆盖，exit 0 |
| 6 | `pnpm test --run`（vitest） | ✅ PASS | 237 test files / 2035 tests |
| 7 | `pnpm build` | ✅ PASS | `check:hardcoding`（1 条 baselined finding，0 new，0 stale）+ `check:security`（exit 0）+ `tsc` ×2 + `vite build`（4452 modules，dist 产物生成） |
| 8 | `pnpm check:security` | ✅ PASS | 见 R4 capability audit；25 个 denial/fixture 测试全绿 |
| 9 | `node .trellis/scripts/verify_contracts.mjs` | ✅ PASS | 40 contract files / 40 AppServices slots |
| 10 | `node .trellis/scripts/verify_backend_roadmap.mjs` | ✅ PASS | 11 phases / 54 unique tasks / 40 slots |

仓库没有 `pnpm lint`，按路线图 §3.2 不把它写进验收命令。

## R1-2 主要 workflow smoke（核心服务链路端到端）

无真实桌面安装环境，等价证据为「真实 migration fixture + 真实 composition 的
自动化 smoke」：

- **Rust 集成 gate suites（8 个，`src-tauri/src/services/*_integration_tests.rs`）**，
  全部通过：
  - `chat_history_integration_tests`：conversation / transcript / search 共享一个
    migrated DB。
  - `chat_runtime_integration_tests`：compose → queue → context 共享一个 DB；queue
    重启恢复。
  - `workflow_execution_integration_tests`：pipeline lifecycle + execution policy +
    message bus/todo 共享一个 DB；lifecycle 重启恢复与 legacy seed。
  - `automation_integration_tests`：cron task / run / retry / handoff 共享一个 DB；
    handoff 跨服务协调；重启不重放。
  - `mcp_hubs_integration_tests`：MCP Hub / Server 共享 catalog DB。
  - `memory_integration_tests`：browse / create / organize / apply / search 共享一个
    migrated DB。
  - `terminal_system_tools_integration_tests`（9.4.1 gate）：terminal / backgroundJobs /
    tunnel / systemToolSettings / hooks 共享一个 config DB。
  - `workspace_files_git_integration_tests`：file tree / document / scm / git review
    共享 workspace 与 repo。
- **Frontend composition smoke**：`createAppServices.test.ts`（28 个测试，逐键路由/
  回退/浏览器 fallback/共享 store 一致性）+ `AppShell.test.tsx`（109 个测试，全
  UI 工作流：chat streaming/queue/context、pipeline lifecycle、cron handoff、MCP、
  memory organizer、terminal/tunnel、settings 等）。
- **前端控制器/映射层**：全部 controller 与 mapper 测试（见 vitest 汇总）。

结论：核心服务链路（chat、pipeline、cron handoff、memory、MCP、terminal/tunnel、
system tools、workspace files/git）端到端可用性由自动化 smoke 覆盖并通过。

## R1-3 无严重安全缺陷审计

- `pnpm check:security` 对真实仓库 exit 0、0 findings；25 个临时仓库 fixture 断言
  （wildcard / fs / shell / http permission、npm alias、object permission、remote
  URL、unreviewed field、CSP/risk drift、runtime route/import drift、非 Mock
  composition）全部拒绝且规则精确。
- 6 个高风控 service gates 保持 `enabled: false`，composition 继续解析到
  policy 批准的 Mock 构造器；`WorkspacePathScope` 路径先验 + denial 测试在册。
- 两条 accepted risks（SEC-CSP-NULL / SEC-CORE-DEFAULT）处置决定见
  `capability-audit-known-limitations.md` §4；结论：保持 accepted（无 packaged
  runtime 环境），等价证据已记录，removalCondition 不变。

## R5-1 feature rollback 全绿（10.4.1 已覆盖，本任务核对）

- `createAppServices.test.ts` 两段逐键回退断言：
  - `rolls back each single feature key to Mock while the others stay Tauri`；
  - `rolls back each remaining single feature key to Mock while the others stay Tauri`。
- 36 个独立 feature key 逐键回退全覆盖；共享键按既定语义跟随主键
  （`chatToolApproval` → `chatStreaming`、`gitReview` → `scm`）。
- 浏览器环境 `isTauriAvailable() === false` 时全键 fallback Mock 断言在册
  （`falls back to Mock implementations...` / chat-history 分组 fallback）。
- 结果：vitest 全绿（2035/2035），rollback 门禁通过；回退是单键 config 变更，无数据
  回滚。

## R5-2 安装包 smoke（可行等价验证）

无真实安装/打包环境（本机无 NSIS/打包产物验证链路），按 PRD 记录等价证据：

| 等价项 | 命令 | 结果 |
|---|---|---|
| 全量 build 产物检查 | `pnpm build`（check:hardcoding + check:security + tsc ×2 + vite build） | ✅ `dist/index.html` + assets 完整生成，4452 modules，exit 0 |
| 主要命令回归（后端） | `cargo fmt/clippy/test` | ✅ 560 tests |
| 主要命令回归（前端） | `pnpm test --run` | ✅ 237 files / 2035 tests |
| Rust 侧编译面 | clippy `--all-targets` 编译 lib + main + tests | ✅ 无 warnings-as-errors |
| 契约/矩阵回归 | `verify_contracts.mjs` + `verify_backend_roadmap.mjs` | ✅ |

等价证据边界（如实记录）：未执行真实 Windows 安装包的安装/启动/签名/更新链路；
`SEC-CSP-NULL` 与 `SEC-CORE-DEFAULT` 的 packaged-runtime 移除证据仍然缺失，风险
记录保持 accepted（见 capability audit）。
